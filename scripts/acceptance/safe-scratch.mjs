// Shared guard of the acceptance scripts: they write only into a scratch data folder (ASM_DATA_DIR) and may remove what
// they made there. A scratch folder that is, holds or sits inside the live data folder (or the app's own data/ folder)
// is refused, with the real path of each folder compared (links followed) and, on Windows, without letter case.
// Run from a git worktree, the MAIN checkout's data/ folder (the live app's) is guarded as well. A drive root or a path of
// fewer than 2 folders is refused too.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const APP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const MIN_SEGMENTS = 2;

/** The app's own data/ folder (where the app keeps its data when ASM_DATA_DIR is not set). */
export const APP_DATA = path.join(APP_ROOT, 'data');

/**
 * The data/ folder of the main checkout, beside the common .git that `git rev-parse --git-common-dir` names (an args array,
 * no shell). null when git cannot say or the common folder is not a checkout's .git. `run` is the tests' stand-in.
 */
export function mainCheckoutData(cwd = APP_ROOT, run = execFileSync) {
  let common;
  try {
    common = String(run('git', ['rev-parse', '--git-common-dir'], { cwd, encoding: 'utf8', timeout: 10_000 })).trim();
  } catch {
    return null;
  }
  const gitDir = path.resolve(cwd, common);
  return common !== '' && path.basename(gitDir) === '.git' ? path.join(path.dirname(gitDir), 'data') : null;
}

/** The main checkout's data/ folder, found once. */
export const MAIN_DATA = mainCheckoutData();

/** The real path of `p`; a folder not made yet is resolved through its nearest existing parent. */
function realPathOf(p) {
  const rest = [];
  let current = path.resolve(p);
  for (;;) {
    try {
      return path.join(fs.realpathSync.native(current), ...[...rest].reverse());
    } catch {
      const parent = path.dirname(current);
      if (parent === current) return path.resolve(p);
      rest.push(path.basename(current));
      current = parent;
    }
  }
}

/** `p` as it is compared: real path, no trailing separator, lower case on win32. opts: { platform, realpath } (the tests' stand-ins). */
export function canonicalPath(p, { platform = process.platform, realpath = realPathOf } = {}) {
  const real = path.resolve(realpath(path.resolve(p)));
  const bare = real.length > path.parse(real).root.length ? real.replace(/[\\/]+$/, '') : real;
  return platform === 'win32' ? bare.toLowerCase() : bare;
}

/** Whether `p` is strictly inside `root`. */
export function isInside(root, p, opts) {
  const r = canonicalPath(root, opts);
  const c = canonicalPath(p, opts);
  return c.startsWith(r.endsWith(path.sep) ? r : `${r}${path.sep}`) && c !== r;
}

/** Whether `p` is `root` or inside it. */
export const isSameOrInside = (root, p, opts) => canonicalPath(root, opts) === canonicalPath(p, opts) || isInside(root, p, opts);

/** How many folders `p` has below its root (C:\a\b is 2; a drive root is 0). */
function segmentCount(p, opts) {
  const real = canonicalPath(p, opts);
  return real.slice(path.parse(real).root.length).split(/[\\/]+/).filter(Boolean).length;
}

/**
 * Why `scratch` may not be the scratch data folder (a plain sentence), else null: not given, the live data folder or inside
 * it, holding it, the app's own or the main checkout's data folder or inside it, or holding it, or a root / a path of fewer
 * than 2 folders. opts: { appData, mainData, platform, realpath }.
 */
export function scratchProblem({ scratch, live, appData = APP_DATA, mainData = MAIN_DATA, ...opts }) {
  if (typeof scratch !== 'string' || scratch.trim() === '') return 'ASM_DATA_DIR is not set: give a scratch folder';
  if (isSameOrInside(live, scratch, opts)) return 'the scratch folder is the live data folder or inside it';
  if (isInside(scratch, live, opts)) return 'the scratch folder holds the live data folder';
  if (isSameOrInside(appData, scratch, opts)) return "the scratch folder is the app's own data folder or inside it";
  if (isInside(scratch, appData, opts)) return "the scratch folder holds the app's own data folder";
  if (mainData && isSameOrInside(mainData, scratch, opts)) return "the scratch folder is the main checkout's data folder or inside it";
  if (mainData && isInside(scratch, mainData, opts)) return "the scratch folder holds the main checkout's data folder";
  if (segmentCount(scratch, opts) < MIN_SEGMENTS) return `the scratch folder is a drive root or has fewer than ${MIN_SEGMENTS} folders in its path`;
  return null;
}

/** Whether a script may remove `target`: strictly inside the scratch folder and never a protected data folder (live, app, main checkout), nor a folder holding one. */
export function safeToRemove({ scratch, live, appData = APP_DATA, mainData = MAIN_DATA }, target, opts) {
  return isInside(scratch, target, opts)
    && [live, appData, mainData].every((kept) => !kept || (!isSameOrInside(kept, target, opts) && !isInside(target, kept, opts)));
}
