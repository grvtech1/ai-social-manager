// Editor 2c real-data acceptance: "Preview this section" made by the app's own job (renderEditorWindowPreview: the real
// planner, the real join of the ORIGINAL takes and the real renderContent) for every video that has takes, on a COPY of
// the live database. Everything the run writes goes to the scratch data folder (ASM_DATA_DIR); the live data folder is
// only read (the take files and the pictures the points use). The live app.db is never opened.
//   ASM_DATA_DIR=<scratch folder> node scripts/acceptance/editor-window-real.mjs <db copy, not app.db> <live data folder>
// Per video, two windows (near the start, the middle; default length): wall time, window seconds, the file made
// (size, frames, length, sound), the `approximate` notes, captions holding only the window's words, and the same
// request again answered from the kept preview. Pass: every window made, its frames = the window's frames +/- 1, sound,
// median wall time <= 45 s. Scratch renders are removed at the end (KEEP=1 keeps them).
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { isInside, safeToRemove, scratchProblem } from './safe-scratch.mjs';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const mod = (p) => import(pathToFileURL(path.join(APP, p)).href);
const given = (arg) => typeof arg === 'string' && arg.trim() !== ''; // never the current folder by default
const dbCopy = path.resolve(process.argv[2] ?? '');
const live = path.resolve(process.argv[3] ?? '');
const scratch = path.resolve(process.env.ASM_DATA_DIR ?? '');
const isFile = (p) => fs.statSync(p, { throwIfNoEntry: false })?.isFile() === true;
const isDir = (p) => fs.statSync(p, { throwIfNoEntry: false })?.isDirectory() === true;
const refusal = given(process.argv[3]) && isDir(live) ? scratchProblem({ scratch: process.env.ASM_DATA_DIR, live }) : null;
if (!given(process.argv[2]) || !given(process.argv[3]) || !isFile(dbCopy) || path.basename(dbCopy) === 'app.db' || isInside(live, dbCopy)
  || !isDir(live) || refusal !== null) {
  console.error('Usage: ASM_DATA_DIR=<scratch folder> node scripts/acceptance/editor-window-real.mjs <db copy, not app.db> <live data folder>');
  if (refusal) console.error(`Refused: ${refusal}`);
  process.exit(2);
}
process.env.ASM_NO_WORKER = '1';
const MAX_MEDIAN_SECONDS = 45;
const NO_SECRETS = Object.freeze({ has: () => false, get: async () => null });

const { paths, ensureDataDirs } = await mod('src/config.js');
const { openDatabase } = await mod('src/db/database.js');
const { getSettings } = await mod('src/core/settings.js');
const { getEditorDraft } = await mod('src/content/edit-drafts.js');
const { renderEditorWindowPreview, windowRequest } = await mod('src/content/editor-window-preview.js');
const { readKept } = await mod('src/content/editor-window-store.js');
const { planStoryJoin } = await mod('src/content/story-plan.js');
const { renderContent } = await mod('src/media/render.js');
const { runBinary, locateFfmpeg } = await mod('src/media/ffmpeg.js');
const { tokensOf } = await mod('src/edit/tokens.js');
if (path.resolve(paths.data) !== scratch) { console.error('SETUP: the app data folder is not the scratch folder'); process.exit(2); }
ensureDataDirs();

/** { w, h, frames, seconds, audio } of a made file. */
async function streams(file) {
  const out = (await runBinary(locateFfmpeg().ffprobe, ['-v', 'error', '-count_packets', '-show_entries', 'stream=codec_type,width,height,duration,nb_read_packets', '-of', 'json', file], { timeoutMs: 120_000 })).stdout;
  const s = JSON.parse(out).streams;
  const v = s.find((x) => x.codec_type === 'video');
  return { w: v.width, h: v.height, frames: Number(v.nb_read_packets), seconds: Number(v.duration), audio: s.some((x) => x.codec_type === 'audio') };
}

/** The words of an SRT file's cues. */
const srtWords = (text) => text.split(/\r?\n/).filter((l) => l.trim() && !/^\d+$/.test(l.trim()) && !l.includes('-->')).flatMap((l) => tokensOf(l));

/** The real job with the real planner and render, watched: the plan, the mini package and the captions it made. */
function watched(seen) {
  return {
    plan: async (args) => { const r = await planStoryJoin(args); seen.edit = r.edit; return r; },
    render: async (args) => {
      const r = await renderContent(args);
      const row = args.db.get('SELECT srt_path FROM renders WHERE id = ?', r.renderId);
      seen.srt = row?.srt_path && fs.existsSync(row.srt_path) ? fs.readFileSync(row.srt_path, 'utf8') : null;
      seen.narration = args.packageHint.scenes.map((s) => s.narration).join(' ');
      return r;
    },
  };
}

/** One window made, checked, then asked for again. */
async function oneWindow({ db, settings, id, rev, from, seen }) {
  const t0 = Date.now();
  const out = await renderEditorWindowPreview({ db, secrets: NO_SECRETS, settings, contentId: id, rev, from, deps: watched(seen) });
  const wall = (Date.now() - t0) / 1000;
  const file = path.join(paths.media, id, 'window-preview', `${out.key}.mp4`);
  const got = await streams(file);
  const want = Math.round(out.seconds * 30);
  const allowed = new Set(tokensOf(seen.narration ?? ''));
  const said = seen.srt ? srtWords(seen.srt) : [];
  const stray = [...new Set(said.filter((w) => !allowed.has(w)))];
  const t1 = Date.now();
  const again = await renderEditorWindowPreview({ db, secrets: NO_SECRETS, settings, contentId: id, rev, from, deps: watched({}) });
  const routeHit = readKept(id)?.requestKeys.includes(windowRequest(db, settings, id, { rev, from, length: 8 }).requestKey) ?? false;
  const checks = { made: true, frames: Math.abs(got.frames - want) <= 1, sound: got.audio, captionsOnlyWindow: said.length > 0 && stray.length === 0, cacheHit: again.reused === true && routeHit };
  return {
    from, window: [out.from, out.to], seconds: out.seconds, wallSeconds: Number(wall.toFixed(1)), againSeconds: Number(((Date.now() - t1) / 1000).toFixed(1)),
    file: `${got.w}x${got.h} ${got.frames}f ${got.seconds.toFixed(3)}s ${(fs.statSync(file).size / 1048576).toFixed(1)}MB`, wantFrames: want,
    approximate: out.approximate, captionWords: said.length, strayCaptionWords: stray.slice(0, 10), checks, pass: Object.values(checks).every(Boolean),
  };
}

/** Both windows of one video, or why it cannot have one. */
async function oneVideo(db, settings, id) {
  const rev = getEditorDraft(db, id).rev;
  try {
    windowRequest(db, settings, id, { rev, from: 0, length: 8 });
  } catch (err) {
    return [{ id, notWindowable: `${err.status ?? ''} ${err.message}` }];
  }
  const rows = [];
  const seen = {};
  for (const pick of ['start', 'middle']) {
    const from = pick === 'start' ? 0.5 : Math.round((seen.edit?.seconds ?? 20) * 5) / 10;
    try {
      rows.push({ id, pick, ...(await oneWindow({ db, settings, id, rev, from, seen })) });
    } catch (err) {
      rows.push({ id, pick, from, pass: false, fail: String(err?.stack ?? err).slice(0, 600) });
    }
  }
  return rows;
}

const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : null; };

const db = openDatabase(dbCopy);
const settings = getSettings(db);
const ids = db.all("SELECT DISTINCT content_id AS id FROM assets WHERE kind = 'take_video' AND content_id IS NOT NULL ORDER BY content_id").map((r) => r.id);
const rows = [];
try {
  for (const id of ids) for (const r of await oneVideo(db, settings, id)) { rows.push(r); console.log(JSON.stringify(r)); }
} finally {
  db.close();
  if (process.env.KEEP !== '1') for (const dir of [paths.media, paths.tmp, path.join(paths.data, 'cache')]) if (safeToRemove({ scratch, live }, dir)) fs.rmSync(dir, { recursive: true, force: true });
}
const made = rows.filter((r) => r.window);
const failed = rows.filter((r) => r.pass === false);
const med = median(made.map((r) => r.wallSeconds));
const pass = made.length > 0 && failed.length === 0 && med !== null && med <= MAX_MEDIAN_SECONDS;
console.log(JSON.stringify({ videos: ids.length, windows: made.length, failed: failed.length, notWindowable: rows.filter((r) => r.notWindowable).length, medianWallSeconds: med, pass }));
process.exit(pass ? 0 : 1);
