// Is this file the live database, under any name? The release check opens a COPY only. Compared on real paths (links followed),
// by file identity (a hard link has another name for the same file), and by place: any app.db in a folder named "data" under
// this checkout or the main checkout of the app (a worktree's own data folder is not the live one, but the main one is).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { paths } from '../src/config.js';

const MESSAGE = 'That is the live database (or another name for it). Make a copy and name the copy.';
const same = (a, b) => a.toLowerCase() === b.toLowerCase();

/** The real path of `p` (links followed); the part that is not there yet is added back. */
function realish(p) {
  const rest = [];
  let cur = path.resolve(p);
  while (!fs.existsSync(cur) && path.dirname(cur) !== cur) { rest.unshift(path.basename(cur)); cur = path.dirname(cur); }
  return path.join(fs.realpathSync.native(cur), ...rest);
}

/** This checkout, and the main checkout when this one is a git worktree (its .git is a file that points into the main .git). */
export function appRoots() {
  const here = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const roots = [here];
  try {
    const pointer = /^gitdir:\s*(.+?)\s*$/m.exec(fs.readFileSync(path.join(here, '.git'), 'utf8'))?.[1];
    const main = pointer && /^(.*)[\\/]\.git[\\/]worktrees[\\/]/.exec(path.resolve(here, pointer))?.[1];
    if (main) roots.push(main);
  } catch { /* .git is a folder (the main checkout itself) or absent: the one root is all there is */ }
  return roots;
}

/** A plain-words reason to refuse `dbFile`, or null when it is a copy. `dbFile` must exist. */
export function liveDbReason(dbFile, { liveDb = paths.db, roots = appRoots() } = {}) {
  const real = fs.realpathSync.native(dbFile);
  if (liveDb && fs.existsSync(liveDb)) {
    if (same(real, fs.realpathSync.native(liveDb))) return MESSAGE;
    const a = fs.statSync(real, { bigint: true });
    const b = fs.statSync(liveDb, { bigint: true });
    if (a.ino !== 0n && a.dev === b.dev && a.ino === b.ino) return MESSAGE;
  }
  const dir = path.dirname(real);
  const inData = path.basename(real).toLowerCase() === 'app.db' && path.basename(dir).toLowerCase() === 'data';
  return inData && roots.some((r) => same(realish(r), path.dirname(dir))) ? MESSAGE : null;
}
