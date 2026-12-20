// Shared guards for the Phase 04 acceptance scripts (p04-t4-deck.mjs, p04-t6-hooks.mjs), on top of safe-scratch.mjs: a run never
// writes in or around an app data folder, and it works only in a fresh folder of its own.
import fs from 'node:fs';
import path from 'node:path';
import { MAIN_DATA, safeToRemove, scratchProblem } from './safe-scratch.mjs';

/** A path from a flag or an environment variable; an empty value counts as missing. */
export const given = (...values) => values.find((v) => typeof v === 'string' && v.trim() !== '') ?? null;

/** The live data folder: ASM_LIVE_DATA_DIR, else the main checkout's data folder as git names it; null when neither is known. */
export const liveData = () => given(process.env.ASM_LIVE_DATA_DIR) ?? MAIN_DATA;

/**
 * Why `dir` must not be written by an acceptance run, or null when it may: in or holding the live data folder, the app's own or
 * the main checkout's data folder (safe-scratch.mjs: real paths, any letter case, through links), or a drive root. The live
 * folder's path is only compared; nothing in it is read.
 */
export function unsafeDir(dir) {
  const live = liveData();
  if (!live) return 'set ASM_LIVE_DATA_DIR to the live app data folder: git could not name the main checkout (the path is only compared, never opened)';
  return scratchProblem({ scratch: dir, live });
}

/** A new, empty folder inside `outDir` for this run only. */
export function freshWork(outDir, prefix) {
  fs.mkdirSync(outDir, { recursive: true });
  return fs.mkdtempSync(path.join(outDir, `${prefix}-`));
}

/** Removes this run's work folder, only when it is strictly inside `outDir` and holds no data folder. */
export function removeWork(outDir, work) {
  if (safeToRemove({ scratch: outDir, live: liveData() }, work)) fs.rmSync(work, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 });
}

/** True when `p` is an existing file (not a folder). */
export const isFile = (p) => { try { return fs.statSync(p).isFile(); } catch { return false; } };

/**
 * After this, an error the script does not catch is reported as a harness error with exit 3, never as a scenario FAIL (exit 1).
 * The work folder is kept for a look and named in the message.
 */
export function harnessErrorsExit3(where) {
  process.on('uncaughtException', (e) => {
    const w = where();
    // written synchronously: a pipe on Windows may drop a console write that process.exit cuts off
    fs.writeSync(2, `HARNESS ERROR (no scenario verdict): ${e?.stack ?? e}\n${w ? `work folder kept: ${w}\n` : ''}`);
    process.exit(3);
  });
}
