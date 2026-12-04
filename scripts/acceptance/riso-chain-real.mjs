// Real-data acceptance for the Riso render -> check -> File chain (4 Dec 2026).
// Run by hand only, never from the automated test suite. One heavy job at a time: not while a suite or another render runs.
//   node scripts/acceptance/riso-chain-real.mjs [reel-folder-name]      (default ai-moe-ep4; a full render takes ~30 min)
//   REUSE=1 node scripts/acceptance/riso-chain-real.mjs                 (re-run only the check + File on the last render)
//
// Works on a COPY of the reel under RISO_ACCEPT_BASE: the real reel folder, the live database and the live settings are never touched.
// The app's real job handlers run riso.render -> riso.gate -> riso.file (dry run), then the files are checked:
//   the passed render is placed at <reel>/app/final.mp4 (same bytes), an older video there is moved to app/_superseded
//   (a hard-linked filed copy stays untouched), the render folder keeps only out/final.mp4, and the File step accepts the video.
// Folders: RISO_WORK_DIR (holds reels/<name> and reels/_riso), RISO_LIB_DIR (holds .venv), RISO_ACCEPT_BASE (scratch, deleted and
// made again unless REUSE=1). The first two fall back to risoWorkDir / risoLibDir in this app's data/local-tools.json.
// Exits 0 on pass, 1 on any failure, 2 on a setup problem.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const setupFail = (msg) => { console.error(msg); process.exit(2); };

function liveRisoTools() {
  try { return JSON.parse(fs.readFileSync(path.join(root, 'data', 'local-tools.json'), 'utf8')); } catch { return {}; }
}
const live = liveRisoTools();
const W = process.env.RISO_WORK_DIR || live.risoWorkDir;
const LIB = process.env.RISO_LIB_DIR || live.risoLibDir;
const BASE = process.env.RISO_ACCEPT_BASE || path.join(os.tmpdir(), 'riso-chain-accept');
const REEL_NAME = process.argv[2] || 'ai-moe-ep4';
const REUSE = process.env.REUSE === '1';
if (!W || !fs.existsSync(path.join(W, 'reels', REEL_NAME))) setupFail(`Set RISO_WORK_DIR to the folder that holds reels/${REEL_NAME}`);
if (!fs.existsSync(path.join(W, 'reels', '_riso'))) setupFail('The Riso engine (reels/_riso) is missing under RISO_WORK_DIR');
const PY = path.join(LIB ?? '', '.venv', 'Scripts', 'python.exe');
if (!LIB || !fs.existsSync(PY)) setupFail('Set RISO_LIB_DIR to the folder that holds .venv (the render Python)');
if (path.resolve(BASE).startsWith(path.resolve(W))) setupFail('RISO_ACCEPT_BASE must be outside RISO_WORK_DIR');

const reel = path.join(BASE, 'reels', REEL_NAME);
if (!REUSE) {
  fs.rmSync(BASE, { recursive: true, force: true });
  for (const d of ['reels', 'data', 'scratch', 'lock']) fs.mkdirSync(path.join(BASE, d), { recursive: true });
  fs.cpSync(path.join(W, 'reels', REEL_NAME), reel, { recursive: true });
} else if (!fs.existsSync(path.join(BASE, 'data', 'proof.db'))) {
  setupFail('REUSE=1 needs an earlier full run in RISO_ACCEPT_BASE');
}
// An older video already at app/final.mp4, hard-linked like a filed video would be: it must be moved aside, not overwritten.
fs.mkdirSync(path.join(reel, 'app'), { recursive: true });
fs.rmSync(path.join(reel, 'app', '_superseded'), { recursive: true, force: true });
fs.rmSync(path.join(BASE, 'filed-copy.mp4'), { force: true });
fs.writeFileSync(path.join(reel, 'app', 'final.mp4'), 'OLDER_VIDEO');
fs.linkSync(path.join(reel, 'app', 'final.mp4'), path.join(BASE, 'filed-copy.mp4'));

// Must be set before any app module is imported so the app's paths resolve under BASE.
process.env.ASM_DATA_DIR = path.join(BASE, 'data');
process.env.ASM_REELS_PROJECTS_ROOT = path.join(BASE, 'reels');
process.env.RISO_SCRATCH = path.join(BASE, 'lock');
fs.writeFileSync(path.join(BASE, 'data', 'local-tools.json'), JSON.stringify({
  risoWorkDir: W, risoLibDir: LIB, risoPythonExe: PY, risoScratchDir: path.join(BASE, 'scratch'),
}));

// Everything below runs in main(): an unexpected error prints and exits 1. A crash left at the top level kept node alive for hours
// (the job handlers hold the database open), 4 Dec.
async function main() {
const mod = (rel) => import(pathToFileURL(path.join(root, rel)).href);
const { ensureDataDirs } = await mod('src/config.js');
ensureDataDirs();
const { openDatabase } = await mod('src/db/database.js');
const { insertEpisode, listStepsForEpisode } = await mod('src/riso/steps-store.js');
const { importPack, activatePack } = await mod('src/riso/engine/pack.js');
const { createHandlers } = await mod('src/jobs/handlers.js');
const { localTools } = await mod('src/core/local-tools.js');
const { risoScratchBase, fromScratchRel } = await mod('src/riso/render/scratch-paths.js');

const db = openDatabase(path.join(BASE, 'data', 'proof.db'));
const pack = REUSE ? null : await importPack(path.join(W, 'reels', '_riso'), path.join(BASE, 'data'));
if (pack) await activatePack(path.join(BASE, 'data'), pack.sha12);
const settings = { risoReels: { enabled: true } };
const handlers = createHandlers({ db, secrets: {}, getSettings: () => settings });
const ep = REUSE ? db.get('SELECT * FROM riso_episodes WHERE reel_rel = ?', REEL_NAME)
  : insertEpisode(db, { reelRel: REEL_NAME, series: 'acceptance', number: 1, title: `${REEL_NAME} acceptance`, manifestSha: 'acceptance' });
const ctx = (type) => ({ log: (m) => console.log(`[${type}]`, String(m).slice(0, 160)), signal: new AbortController().signal, job: { id: `job-${type}` } });

const t0 = Date.now();
let render;
if (REUSE) {
  const r = db.get("SELECT * FROM riso_steps WHERE kind = 'render' AND status = 'done' ORDER BY created_at DESC LIMIT 1");
  if (!r) setupFail('REUSE=1: no finished render in the earlier run');
  render = { stepId: r.id, outRel: JSON.parse(r.result_json).outRel };
  // One check per render is the app's rule, so the earlier check row goes (scratch acceptance DB only).
  db.run("DELETE FROM riso_steps WHERE kind = 'gate' AND parent_id = ?", render.stepId);
} else {
  const voiceDir = process.env.RISO_VOICE_DIR || 'vo_v1';
  render = await handlers['riso.render']({ episodeId: ep.id, engineSha: pack.sha12, voiceDir }, ctx('render'));
}
console.log('RENDER', JSON.stringify(render), `${Math.round((Date.now() - t0) / 1000)} s`);
const gate = await handlers['riso.gate']({ stepId: render.stepId }, ctx('gate'));
console.log('CHECK', JSON.stringify({ allOk: gate.allOk, failed: gate.failed, placeError: gate.placeError }));

const md5 = (f) => createHash('md5').update(fs.readFileSync(f)).digest('hex');
const outDir = fromScratchRel(risoScratchBase(localTools()), render.outRel);
const scratchFinal = path.join(outDir, 'final.mp4');
const jobDir = path.dirname(outDir);
const appFinal = path.join(reel, 'app', 'final.mp4');
const asideDir = path.join(reel, 'app', '_superseded');
let fails = 0;
const check = (label, ok) => { console.log(ok ? '  PASS' : '  FAIL', label); if (!ok) fails++; };
check('quality check passed', gate.allOk === true);
check('render video still in scratch (the player reads it)', fs.existsSync(scratchFinal));
check(`job folder holds only out/ (${fs.readdirSync(jobDir).join(',')})`, fs.readdirSync(jobDir).join(',') === 'out');
check(`out/ holds only final.mp4 (${fs.existsSync(outDir) ? fs.readdirSync(outDir).join(',') : 'missing'})`,
  fs.existsSync(outDir) && fs.readdirSync(outDir).join(',') === 'final.mp4');
check('reel app/final.mp4 is the passed render (same bytes)', fs.existsSync(scratchFinal) && md5(appFinal) === md5(scratchFinal));
const aside = fs.existsSync(asideDir) ? fs.readdirSync(asideDir) : [];
check(`older video moved to app/_superseded (${aside.join(',')})`,
  aside.length === 1 && fs.readFileSync(path.join(asideDir, aside[0]), 'utf8') === 'OLDER_VIDEO');
check('hard-linked filed copy untouched', fs.readFileSync(path.join(BASE, 'filed-copy.mp4'), 'utf8') === 'OLDER_VIDEO');
check('no temp file left in app/', !fs.readdirSync(path.join(reel, 'app')).some((n) => n.endsWith('.part')));
const gateStep = listStepsForEpisode(db, ep.id).find((s) => s.kind === 'gate' && s.parent_id === render.stepId);
const gateResult = JSON.parse(gateStep?.result_json ?? '{}');
check(`check step records placedRel (${gateResult.placedRel})`, gateResult.placedRel === 'app/final.mp4');
console.log('  checks', JSON.stringify(gate.gates));
const probe = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration:stream=codec_type,nb_frames', '-of', 'json', appFinal], { windowsHide: true }).toString());
console.log('  ffprobe', JSON.stringify(probe));

const file = await handlers['riso.file']({ episodeId: ep.id, mode: 'dry' }, ctx('file'));
console.log('FILE DRY RUN', JSON.stringify(file).slice(0, 600));
check('File step (dry run) finds and accepts the video', Boolean(file) && file.status !== 'failed' && !file.error);
console.log(fails ? `RESULT: ${fails} FAIL` : 'RESULT: ALL PASS');
process.exit(fails ? 1 : 0);
}

main().catch((err) => { console.error('RESULT: ERROR', err); process.exit(1); });
