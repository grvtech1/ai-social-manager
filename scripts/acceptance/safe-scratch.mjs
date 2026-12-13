// Shared guard of the acceptance scripts: they write only into a scratch data folder (ASM_DATA_DIR) and may remove what
// they made there. A scratch folder that is, holds or sits inside the live data folder (or the app's own data/ folder)
// is refused, with the real path of each folder compared (links followed) and, on Windows, without letter case.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** The app's own data/ folder (where the app keeps its data when ASM_DATA_DIR is not set). */
export const APP_DATA = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'data');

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

/**
 * Why `scratch` may not be the scratch data folder (a plain sentence), else null: not given, the live data folder or inside
 * it, holding it, the app's own data folder or inside it, or holding it. opts: { appData, platform, realpath }.
 */
export function scratchProblem({ scratch, live, appData = APP_DATA, ...opts }) {
  if (typeof scratch !== 'string' || scratch.trim() === '') return 'ASM_DATA_DIR is not set: give a scratch folder';
  if (isSameOrInside(live, scratch, opts)) return 'the scratch folder is the live data folder or inside it';
  if (isInside(scratch, live, opts)) return 'the scratch folder holds the live data folder';
  if (isSameOrInside(appData, scratch, opts)) return "the scratch folder is the app's own data folder or inside it";
  if (isInside(scratch, appData, opts)) return "the scratch folder holds the app's own data folder";
  return null;
}

/** Whether a script may remove `target`: strictly inside the scratch folder and never the live or app data folder, nor a folder holding one. */
export function safeToRemove({ scratch, live, appData = APP_DATA }, target, opts) {
  return isInside(scratch, target, opts)
    && !isSameOrInside(live, target, opts) && !isInside(target, live, opts)
    && !isSameOrInside(appData, target, opts) && !isInside(target, appData, opts);
}
