// Real-data acceptance for W0.4 F3 (offer-only catch-up): replays the historical missed slots on a COPY of the database
// with a FAKED clock. The caller makes the copy first (VACUUM INTO); this script never opens the live file, and refuses it by
// name, by folder marker and by path. The copy IS written (migration 36 adds the offers table, offers are recorded in it), so it
// must be a throw-away file. No worker, no click, no adapter and no network: a publish anywhere fails the run.
//   node scripts/acceptance/w04-catch-up.mjs <path to the copy .db> [--now=2026-12-14T09:00:00Z]
// --now is the faked "NOW" of pass 1 (default: the real time, read once at the start). Everything else follows from the times in
// the copy: pass 2 stops after each miss (+5 s, +1 h), with an app restart in the middle.
// Checks: b/c offers at NOW follow the rules (a SQL oracle, not stored numbers) - d posts already published get 0 offers - f offers
//   survive a restart - g nothing is posted by it - h offers at every stop follow the rules - j one key per miss - l/m 0 publishes.
// Exit: 0 all checks pass, 1 a check failed, 2 setup problem.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const MAIN_APP = path.basename(path.dirname(APP)) === '.worktrees' ? path.resolve(APP, '..', '..') : APP;
const setupFail = (msg) => { console.error(`SETUP: ${msg}`); process.exit(2); };

const args = process.argv.slice(2);
const nowArg = args.find((a) => a.startsWith('--now='))?.slice(6);
const copyArg = args.find((a) => !a.startsWith('--'));
if (!copyArg) setupFail('give the path of a COPY of the database: node scripts/acceptance/w04-catch-up.mjs <copy.db> (make it with VACUUM INTO; never pass the live app.db)');
const nowMs = nowArg ? Date.parse(nowArg) : Date.now();
if (!Number.isFinite(nowMs)) setupFail(`--now is not a time: ${nowArg}`);

const sameFile = (a, b) => {
  try {
    const x = fs.statSync(a);
    const y = fs.statSync(b);
    return x.ino !== 0 && x.ino === y.ino && x.dev === y.dev;
  } catch { return false; }
};
const lower = (p) => path.resolve(p).toLowerCase();
/** The live database is refused whatever it is called: by name, by a LIVE marker beside it, by its known paths and by file identity. */
function refuseLive(file) {
  const dir = path.dirname(file);
  const hasMarker = fs.existsSync(dir) && fs.readdirSync(dir).some((n) => n.toUpperCase() === 'LIVE');
  const lives = [path.join(APP, 'data', 'app.db'), path.join(MAIN_APP, 'data', 'app.db')];
  if (process.env.ASM_LIVE_DATA_DIR) lives.push(path.join(path.resolve(process.env.ASM_LIVE_DATA_DIR), 'app.db'));
  const byName = path.basename(file).toLowerCase() === 'app.db';
  const byPattern = /[\\/]ai-social-manager[\\/]data[\\/]/i.test(file);
  // A hard link can be the live database under any name and in any folder: a real copy (VACUUM INTO) has one link only.
  const linked = (() => { try { return fs.statSync(file).nlink > 1; } catch { return false; } })();
  if (linked) setupFail(`refusing ${path.basename(file)}: it is a hard link to another file (it could be the live database). Make a real copy with VACUUM INTO.`);
  if (byName || hasMarker || byPattern || lives.some((l) => lower(l) === lower(file) || sameFile(file, l))) {
    setupFail(`refusing ${path.basename(file)}: it looks like the live database (its name, a LIVE marker beside it, or the live path). This script writes: make a copy (VACUUM INTO) under another name, in a folder of its own, and pass that.`);
  }
}
const copyFile = path.resolve(copyArg);
refuseLive(copyFile);
if (!fs.existsSync(copyFile) || !fs.statSync(copyFile).isFile()) setupFail('the copy does not exist (or is not a file)');
const realCopy = fs.realpathSync(copyFile);
if (realCopy !== copyFile) refuseLive(realCopy);

// The app's own folders are never touched: this run's data folder is throw-away and is removed however it ends.
const work = fs.mkdtempSync(path.join(path.dirname(copyFile), 'accept-w04-'));
const cleanup = () => { try { fs.rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* nothing more to do */ } };
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { cleanup(); process.exit(130); });
process.env.ASM_DATA_DIR = work; // before any app module is imported (src/config.js reads it once)
process.env.ASM_NO_WORKER = '1';

let code = 0;
try {
  const { runCatchUpAcceptance } = await import(pathToFileURL(path.join(APP, 'scripts', 'acceptance', 'w04-catch-up-lib.mjs')).href);
  console.log(`faked NOW: ${new Date(nowMs).toISOString()}  copy: ${path.basename(copyFile)}`);
  const { results } = await runCatchUpAcceptance({ file: copyFile, nowMs, log: (line) => console.log(line) });
  const failed = results.filter((r) => r.status === 'FAIL');
  console.log(failed.length ? `\n${failed.length} check(s) FAILED` : '\nALL CHECKS PASS');
  code = failed.length ? 1 : 0;
} catch (err) {
  console.error(`SETUP: ${err?.stack ?? err}`);
  code = 2;
} finally {
  cleanup();
}
process.exit(code);
