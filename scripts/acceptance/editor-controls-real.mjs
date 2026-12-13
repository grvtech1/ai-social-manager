// Editor 3a + 3b real-data acceptance: sound levels and caption place on ONE real recording video, through the app's own
// "Preview this section" job (renderEditorWindowPreview: the real planner, join and renderContent), on a COPY of the
// live database. Everything the run writes goes to the scratch data folder (ASM_DATA_DIR); the live data folder is only
// read (the take files). The live app.db is never opened.
//   ASM_DATA_DIR=<scratch folder> node scripts/acceptance/editor-controls-real.mjs <db copy, not app.db> <live data folder> [log file]
// His Setup has no music, so a test track (a 6 kHz tone, made here in the scratch folder) is added to the COPY's library
// and chosen for the video: the music is then measured alone through a 6 kHz band-pass, his voice through a 1 kHz low-pass.
// Three sections from the same place: A = as made (Auto captions), B = music 4 steps quieter (-12 dB) + voice 1 step
// louder (+2 dB) + captions Top, C = the same levels + captions Bottom. The finished video is settled at -14 LUFS, so a
// louder voice does not make the video louder: it brings the music and effects down. Pass: (voice - music) rises by >= 10 dB from A to B, both finals at -14 LUFS
// +/- 1, B is a new section (not the kept one), Top captions sit >= 300 px higher than Bottom. Scratch renders go after.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { isInside, safeToRemove, scratchProblem } from './safe-scratch.mjs';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const mod = (p) => import(pathToFileURL(path.join(APP, p)).href);
const given = (arg) => typeof arg === 'string' && arg.trim() !== '';
const dbCopy = path.resolve(process.argv[2] ?? '');
const live = path.resolve(process.argv[3] ?? '');
const logFile = given(process.argv[4]) ? path.resolve(process.argv[4]) : null;
const scratch = path.resolve(process.env.ASM_DATA_DIR ?? '');
const isFile = (p) => fs.statSync(p, { throwIfNoEntry: false })?.isFile() === true;
const isDir = (p) => fs.statSync(p, { throwIfNoEntry: false })?.isDirectory() === true;
const refusal = given(process.argv[3]) && isDir(live) ? scratchProblem({ scratch: process.env.ASM_DATA_DIR, live }) : null;
if (!given(process.argv[2]) || !given(process.argv[3]) || !isFile(dbCopy) || path.basename(dbCopy) === 'app.db' || isInside(live, dbCopy)
  || !isDir(live) || refusal !== null || (logFile && isInside(live, logFile))) {
  console.error('Usage: ASM_DATA_DIR=<scratch folder> node scripts/acceptance/editor-controls-real.mjs <db copy, not app.db> <live data folder> [log file]');
  if (refusal) console.error(`Refused: ${refusal}`);
  process.exit(2);
}
process.env.ASM_NO_WORKER = '1';
const NO_SECRETS = Object.freeze({ has: () => false, get: async () => null });
const TARGET = -14;
const MUSIC_ID = 'ast_acc_controls_tone';

const { paths, ensureDataDirs } = await mod('src/config.js');
const { openDatabase } = await mod('src/db/database.js');
const { getSettings } = await mod('src/core/settings.js');
const { commandEditorDraft, getEditorDraft } = await mod('src/content/edit-drafts.js');
const { renderEditorWindowPreview, windowRequest } = await mod('src/content/editor-window-preview.js');
const { renderContent } = await mod('src/media/render.js');
const { ffmpeg } = await mod('src/media/ffmpeg.js');
const { nowIso, sha256File } = await mod('src/core/util.js');
if (path.resolve(paths.data) !== scratch) { console.error('SETUP: the app data folder is not the scratch folder'); process.exit(2); }
ensureDataDirs();
const rows = [];
const say = (row) => { rows.push(row); console.log(JSON.stringify(row)); };

/** The test track in the scratch folder, added to the COPY's shared library (content_id NULL) as music. */
async function addToneTrack(db) {
  const file = path.join(paths.uploads, 'acc-controls-tone.m4a');
  await ffmpeg(['-y', '-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=6000:duration=30:sample_rate=48000', '-af', 'volume=-6dB', '-c:a', 'aac', '-b:a', '64k', file]);
  db.run('DELETE FROM assets WHERE id = ?', MUSIC_ID);
  db.run("INSERT INTO assets (id,kind,path,original_name,sha256,origin,usage_rights,content_id,created_at,meta_json) VALUES (?,'music',?,?,?,'user_upload','owned',NULL,?,'{}')", MUSIC_ID, file, 'acc tone.m4a', await sha256File(file), nowIso());
}

/** Integrated loudness (LUFS) of a file's sound after `af` (or as it is). */
async function lufs(file, af = '') {
  const { stderr } = await ffmpeg(['-v', 'info', '-i', file, '-vn', '-af', `${af ? `${af},` : ''}ebur128=framelog=quiet`, '-f', 'null', '-'], { timeoutMs: 120_000 });
  return Number(stderr.match(/I:\s+(-?[\d.]+) LUFS/g)?.pop()?.match(/-?[\d.]+/)?.[0]);
}

const MUSIC_BAND = 'bandpass=f=6000:width_type=h:w=300,bandpass=f=6000:width_type=h:w=300';
const VOICE_BAND = 'lowpass=f=1000,lowpass=f=1000';

/** The y of each caption: its \pos y when placed, else the frame height minus its MarginV (its style's when 0; Auto = Setup's band). */
function captionYs(ass) {
  const lines = ass.split(/\r?\n/);
  const styleMargin = new Map(lines.filter((l) => l.startsWith('Style:')).map((l) => { const f = l.slice(6).split(','); return [f[0].trim(), Number(f[21])]; }));
  return lines.filter((l) => l.startsWith('Dialogue:')).map((l) => {
    const pos = l.match(/\\pos\(([\d.]+),([\d.]+)\)/);
    if (pos) return Number(pos[2]);
    const f = l.split(',');
    return 1920 - (Number(f[7]) || styleMargin.get(f[3]?.trim()) || 0);
  });
}

/** One section made by the app's job; the render's captions.ass is read before the job removes the render folder. */
async function section(db, settings, id, from, label) {
  const seen = {};
  const render = async (args) => {
    const r = await renderContent(args);
    const row = args.db.get('SELECT dir FROM renders WHERE id = ?', r.renderId);
    const ass = row?.dir && path.join(row.dir, 'captions.ass');
    seen.ys = ass && isFile(ass) ? captionYs(fs.readFileSync(ass, 'utf8')) : [];
    return r;
  };
  const rev = getEditorDraft(db, id).rev;
  const t0 = Date.now();
  const out = await renderEditorWindowPreview({ db, secrets: NO_SECRETS, settings, contentId: id, rev, from, deps: { render } });
  const file = path.join(paths.media, id, 'window-preview', `${out.key}.mp4`);
  const ys = seen.ys ?? [];
  const sorted = [...ys].sort((a, b) => a - b);
  const levels = { total: await lufs(file), voice: await lufs(file, VOICE_BAND), music: await lufs(file, MUSIC_BAND) };
  const row = { label, from: out.from, to: out.to, reused: out.reused === true, wallSeconds: Number(((Date.now() - t0) / 1000).toFixed(1)), levels, voiceMinusMusic: Number((levels.voice - levels.music).toFixed(1)), captions: ys.length, captionYMedian: sorted.length ? sorted[Math.floor(sorted.length / 2)] : null };
  say(row);
  return row;
}

/** The first recording video that can have a section; null when none. */
function pickVideo(db, settings) {
  const ids = db.all("SELECT DISTINCT content_id AS id FROM assets WHERE kind = 'take_video' AND content_id IS NOT NULL ORDER BY content_id").map((r) => r.id);
  for (const id of ids) {
    try { windowRequest(db, settings, id, { rev: getEditorDraft(db, id).rev, from: 0, length: 8 }); return id; } catch { /* not windowable */ }
  }
  return null;
}

const step = (db, id, command) => commandEditorDraft(db, id, getEditorDraft(db, id).rev, command);

async function run(db) {
  const settings = getSettings(db);
  await addToneTrack(db);
  const id = pickVideo(db, settings);
  if (!id) throw new Error('No recording video can have a section on this copy');
  say({ video: id, title: db.get('SELECT title FROM content_items WHERE id = ?', id)?.title ?? null });
  step(db, id, { type: 'music.set', assetId: MUSIC_ID });
  const a = await section(db, settings, id, 0.5, 'A as made');
  step(db, id, { type: 'mix.set', musicDb: -12, voiceDb: 2 });
  step(db, id, { type: 'caption.place', place: 'top' });
  const b = await section(db, settings, id, 0.5, 'B music 4 steps quieter, voice 1 step louder (the music and effects come down), captions Top');
  step(db, id, { type: 'caption.place', place: 'bottom' });
  const c = await section(db, settings, id, 0.5, 'C same levels, captions Bottom');
  const balanceMoved = Number((b.voiceMinusMusic - a.voiceMinusMusic).toFixed(1));
  const checks = {
    balanceMoved: balanceMoved >= 10,
    loudnessKept: [a, b, c].every((r) => Math.abs(r.levels.total - TARGET) <= 1),
    newSection: !b.reused && !c.reused,
    captionsMoved: Number.isFinite(b.captionYMedian) && Number.isFinite(c.captionYMedian) && c.captionYMedian - b.captionYMedian >= 300,
  };
  return { video: id, balanceMovedDb: balanceMoved, captionY: { auto: a.captionYMedian, top: b.captionYMedian, bottom: c.captionYMedian }, checks, pass: Object.values(checks).every(Boolean) };
}

const db = openDatabase(dbCopy);
let summary;
try {
  summary = await run(db);
} catch (err) {
  summary = { pass: false, fail: String(err?.stack ?? err).slice(0, 800) };
} finally {
  db.close();
  if (process.env.KEEP !== '1') for (const dir of [paths.media, paths.tmp, paths.uploads, path.join(paths.data, 'cache')]) if (safeToRemove({ scratch, live }, dir)) fs.rmSync(dir, { recursive: true, force: true });
}
say({ summary });
if (logFile) fs.writeFileSync(logFile, `${rows.map((r) => JSON.stringify(r)).join('\n')}\n`, 'utf8');
process.exit(summary.pass ? 0 : 1);
