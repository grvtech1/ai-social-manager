// Phase 1 real-data acceptance: one sentence of one real recording video sped to 1.2x through the real editor command
// (commandEditorDraft -> speed.range), planned by the real planner (planStoryJoin) and joined by the real join
// (joinTakes, ORIGINAL takes) on a COPY of the live database. The SRT comes from the real 2c window render
// (renderEditorWindowPreview -> renderContent) of the part after the sped sentence. Everything the run writes goes to
// the scratch data folder (ASM_DATA_DIR), except the four listening samples (local files only, never uploaded).
//   ASM_DATA_DIR=<scratch> node scripts/acceptance/editor-speed-real.mjs <db copy, not app.db> <live data folder> <samples folder> [log file]
// Pass: joined frames = plan frames; a later word's place in the join (cross-correlated with its take) within 1 frame
// of the plan; the SRT cue of that word within 1 frame of the plan. Scratch renders are removed at the end.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { isInside, safeToRemove, scratchProblem } from './safe-scratch.mjs';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const mod = (p) => import(pathToFileURL(path.join(APP, p)).href);
const given = (arg) => typeof arg === 'string' && arg.trim() !== '';
const [dbCopy, live, samples] = [2, 3, 4].map((k) => path.resolve(process.argv[k] ?? ''));
const logFile = given(process.argv[5]) ? path.resolve(process.argv[5]) : null;
const scratch = path.resolve(process.env.ASM_DATA_DIR ?? '');
const isFile = (p) => fs.statSync(p, { throwIfNoEntry: false })?.isFile() === true;
const isDir = (p) => fs.statSync(p, { throwIfNoEntry: false })?.isDirectory() === true;
const refusal = given(process.argv[3]) && isDir(live) ? scratchProblem({ scratch: process.env.ASM_DATA_DIR, live }) : null;
if (![2, 3, 4].every((k) => given(process.argv[k])) || !isFile(dbCopy) || path.basename(dbCopy) === 'app.db' || isInside(live, dbCopy) || !isDir(live)
  || refusal !== null || isInside(live, samples)) {
  console.error('Usage: ASM_DATA_DIR=<scratch> node scripts/acceptance/editor-speed-real.mjs <db copy, not app.db> <live data folder> <samples folder> [log file]');
  if (refusal) console.error(`Refused: ${refusal}`);
  process.exit(2);
}
process.env.ASM_NO_WORKER = '1';
const FRAME = 1 / 30;
const RATE = 16000;
const SAMPLE_SPEEDS = Object.freeze([1, 1.15, 1.2, 1.25]);
const NO_SECRETS = Object.freeze({ has: () => false, get: async () => null });

const { paths, ensureDataDirs } = await mod('src/config.js');
const { openDatabase } = await mod('src/db/database.js');
const { getSettings } = await mod('src/core/settings.js');
const { commandEditorDraft, getEditorDraft, resetEditorDraft } = await mod('src/content/edit-drafts.js');
const { planStoryJoin } = await mod('src/content/story-plan.js');
const { takesOf } = await mod('src/content/takes-job.js');
const { savedTranscript } = await mod('src/media/transcript.js');
const { keptLinesOf, insideLine } = await mod('src/content/edit-words.js');
const { joinTakes } = await mod('src/media/assemble.js');
const { ffmpeg, runBinary, locateFfmpeg } = await mod('src/media/ffmpeg.js');
const { timelineMap } = await mod('src/edit/timeline-map.js');
const { renderEditorWindowPreview } = await mod('src/content/editor-window-preview.js');
const { renderContent } = await mod('src/media/render.js');
if (path.resolve(paths.data) !== scratch) { console.error('SETUP: the app data folder is not the scratch folder'); process.exit(2); }
ensureDataDirs();
const work = fs.mkdtempSync(path.join(paths.tmp, 'acc-speed-'));

const rowsOf = (db, id) => Object.fromEntries(takesOf(db, id).map((t) => [t.id, t]));
const planOf = (db, settings, pkg, takeRows) => planStoryJoin({ db, settings, pkg, takeRows, transcriptOf: savedTranscript });
const onFiles = (edit, takeRows) => edit.segments.map((s) => ({ file: takeRows[s.takeId].path, in: s.in, out: s.out, f0: s.f0, f1: s.f1, frames: s.frames, ...(s.speed ? { speed: s.speed } : {}) }));

/** The first video that plans cleanly with a kept sentence of >= 4 measured words that has two kept sentences after it. */
async function pickVideo(db, settings) {
  const ids = db.all("SELECT DISTINCT content_id AS id FROM assets WHERE kind = 'take_video' AND content_id IS NOT NULL ORDER BY content_id").map((r) => r.id);
  const tried = [];
  for (const id of ids) {
    try {
      // A draft made on an older version takes no change (the screen asks for Reset first): Reset it, as he would.
      const open = getEditorDraft(db, id);
      if (open.stale) resetEditorDraft(db, id, open.rev);
      const pkg = getEditorDraft(db, id).project.package;
      const takeRows = rowsOf(db, id);
      const { edit } = await planOf(db, settings, pkg, takeRows);
      const pick = pickSentence(pkg, takeRows, edit);
      if (pick) return { id, takeRows, ...pick, tried };
      tried.push({ id, why: 'no sentence fits' });
    } catch (err) { tried.push({ id, why: String(err?.message ?? err).slice(0, 160) }); }
  }
  return { tried };
}

/** A kept sentence (by planned order, the 2nd or later) whose words are all measured and two kept sentences follow. */
function pickSentence(pkg, takeRows, edit) {
  for (const [k, planned] of edit.lines.entries()) {
    if (k < 1 || k + 2 >= edit.lines.length) continue;
    const line = (pkg.takePlan?.lines ?? []).find((l) => l.id === planned.id && l.status === 'kept');
    const words = line && takeRows[line.takeId] ? savedTranscript(takeRows[line.takeId])?.words ?? [] : [];
    if (!line || !keptLinesOf(pkg.takePlan, line.takeId).some((l) => l.id === line.id)) continue;
    const idx = words.flatMap((w, i) => (insideLine(w, line) ? [i] : []));
    if (idx.length >= 4 && idx.every((i) => !words[i].est) && idx.at(-1) - idx[0] === idx.length - 1) return { line, firstWord: idx[0], lastWord: idx.at(-1), later: edit.lines[k + 2] };
  }
  return null;
}

/** Mono 16 kHz samples of `file` from `from` for `seconds`. */
async function pcm(file, from, seconds, name) {
  const raw = path.join(work, `${name}.raw`);
  await ffmpeg(['-ss', Math.max(0, from).toFixed(3), '-t', seconds.toFixed(3), '-i', file, '-map', '0:a:0', '-ac', '1', '-ar', String(RATE), '-f', 's16le', raw]);
  const buf = fs.readFileSync(raw);
  fs.rmSync(raw, { force: true });
  return Float64Array.from(new Int16Array(buf.buffer, buf.byteOffset, Math.floor(buf.length / 2)));
}

/** Where (s) the take's sound around `t` sits in the join around `outT`: + = later than the plan. */
async function offsetInJoin(joined, take, t, outT) {
  const lead = 0.15;
  const src = await pcm(take, t, 0.3, 'src');
  const dst = await pcm(joined, outT - lead, 0.6, 'dst');
  const max = Math.round(0.1 * RATE);
  const at = Math.round(lead * RATE);
  let best = { lag: 0, score: -Infinity };
  for (let lag = -max; lag <= max; lag += 1) {
    let dot = 0; let a2 = 0; let b2 = 0;
    for (let i = 0; i < src.length; i += 1) { const b = dst[at + lag + i] ?? 0; dot += src[i] * b; a2 += src[i] * src[i]; b2 += b * b; }
    const score = dot / Math.sqrt((a2 * b2) || 1);
    if (score > best.score) best = { lag, score };
  }
  return { seconds: best.lag / RATE, score: Number(best.score.toFixed(3)) };
}

/** Frames in a made file (packets counted). */
async function framesOf(file) {
  const out = (await runBinary(locateFfmpeg().ffprobe, ['-v', 'error', '-count_packets', '-select_streams', 'v:0', '-show_entries', 'stream=nb_read_packets', '-of', 'json', file], { timeoutMs: 120_000 })).stdout;
  return Number(JSON.parse(out).streams[0].nb_read_packets);
}

/** The SRT the real window render makes from `from` (output s), with the window it chose. */
async function windowSrt(db, settings, id, rev, from) {
  const seen = {};
  const render = async (args) => {
    const r = await renderContent(args);
    const row = args.db.get('SELECT srt_path FROM renders WHERE id = ?', r.renderId);
    seen.srt = row?.srt_path && fs.existsSync(row.srt_path) ? fs.readFileSync(row.srt_path, 'utf8') : '';
    return r;
  };
  const out = await renderEditorWindowPreview({ db, secrets: NO_SECRETS, settings, contentId: id, rev, from, deps: { render } });
  const starts = seen.srt.split(/\r?\n/).filter((l) => l.includes('-->')).map((l) => l.split(' --> ')[0].split(/[:,]/).map(Number)).map(([h, m, s, ms]) => h * 3600 + m * 60 + s + ms / 1000);
  return { window: [out.from, out.to], firstCue: starts[0] ?? null };
}

/** The sentence alone at each speed, as short local mp4 files for his ears. */
async function writeSamples(db, settings, pkg, takeRows, range, lineId) {
  fs.mkdirSync(samples, { recursive: true });
  const files = [];
  for (const speed of SAMPLE_SPEEDS) {
    const { speedRanges: _old, ...plan } = pkg.takePlan;
    const variant = { ...pkg, takePlan: speed === 1 ? plan : { ...plan, speedRanges: [{ ...range, speed }] } };
    const { edit } = await planOf(db, settings, variant, takeRows);
    const segs = onFiles({ segments: edit.segments.filter((s) => s.lineId === lineId) }, takeRows);
    const file = path.join(samples, `sentence-${speed.toFixed(2)}x.mp4`);
    await joinTakes({ segments: segs, out: file, preset: 'veryfast', speed: edit.speed });
    files.push({ speed, file, seconds: Number((segs.length ? edit.segments.filter((s) => s.lineId === lineId).reduce((t, s) => t + s.frames, 0) / 30 : 0).toFixed(3)) });
  }
  return files;
}

/** The whole check on the picked video. */
async function accept(db, settings, v) {
  const draft = getEditorDraft(db, v.id);
  const range = { takeId: v.line.takeId, firstWord: v.firstWord, lastWord: v.lastWord };
  const saved = commandEditorDraft(db, v.id, draft.rev, { type: 'speed.range', ...range, speed: 1.2 });
  const pkg = saved.project.package;
  const stored = pkg.takePlan.speedRanges.find((r) => r.firstWord === v.firstWord);
  const { edit } = await planOf(db, settings, pkg, v.takeRows);
  const joined = path.join(work, 'joined.mp4');
  const t0 = Date.now();
  await joinTakes({ segments: onFiles(edit, v.takeRows), out: joined, preset: 'veryfast', speed: edit.speed });
  const joinSeconds = (Date.now() - t0) / 1000;
  const planFrames = edit.segments.reduce((t, s) => t + s.frames, 0);
  const frames = await framesOf(joined);
  const later = edit.lines.find((l) => l.id === v.later.id);
  const src = timelineMap(edit).toSource(later.start);
  const heard = await offsetInJoin(joined, v.takeRows[src.takeId].path, src.t, later.start);
  const srt = await windowSrt(db, settings, v.id, saved.rev, later.start + 0.05);
  const cueAt = srt.firstCue === null ? null : srt.window[0] + srt.firstCue;
  const sampleFiles = await writeSamples(db, settings, pkg, v.takeRows, { ...range, from: stored.from, to: stored.to }, v.line.id);
  const checks = { frames: frames === planFrames, laterWordInJoin: Math.abs(heard.seconds) <= FRAME && heard.score > 0.5, srtCue: cueAt !== null && Math.abs(cueAt - later.start) <= FRAME };
  return {
    video: v.id, sentence: { lineId: v.line.id, words: v.lastWord - v.firstWord + 1 }, sped: edit.segments.filter((s) => s.speed === 1.2).length, pace: edit.speed,
    planSeconds: edit.seconds, planFrames, joinedFrames: frames, joinSeconds: Number(joinSeconds.toFixed(1)),
    laterWord: { lineId: later.id, planAt: later.start, joinOffsetMs: Math.round(heard.seconds * 1000), correlation: heard.score },
    srt: { window: srt.window, cueAt, deltaMs: cueAt === null ? null : Math.round((cueAt - later.start) * 1000) },
    samples: sampleFiles, checks, pass: Object.values(checks).every(Boolean),
  };
}

const db = openDatabase(dbCopy);
const settings = getSettings(db);
let report;
try {
  const v = await pickVideo(db, settings);
  report = v.id ? { tried: v.tried, ...(await accept(db, settings, v)) } : { tried: v.tried, pass: false, fail: 'no video plans cleanly with a sentence that fits' };
} catch (err) {
  report = { pass: false, fail: String(err?.stack ?? err).slice(0, 800) };
} finally {
  db.close();
  if (process.env.KEEP !== '1') for (const dir of [paths.media, paths.tmp, paths.uploads, path.join(paths.data, 'cache')]) if (safeToRemove({ scratch, live }, dir)) fs.rmSync(dir, { recursive: true, force: true });
}
const line = JSON.stringify({ at: new Date().toISOString(), ...report });
console.log(line);
if (logFile) fs.appendFileSync(logFile, `${line}\n`);
process.exit(report.pass ? 0 : 1);
