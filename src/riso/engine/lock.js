// Phase 3A: render lock for riso jobs.
// The lock file is <scratchDir>/render.lock, with JSON {pid, jobId, at}.
// This is the same file and shape as _riso/render-lock.mjs so CLI renders
// and app renders never overlap (they both refuse when the lock is held).
//
// Open with 'wx' (exclusive create): if the file already exists the write fails,
// and we either take over (stale pid) or throw LockHeldError.
import fs from 'node:fs';
import path from 'node:path';

export const LOCK_NAME = 'render.lock';

/** Grace period: a lock file being written right now may be empty for a moment. */
const UNREADABLE_GRACE_MS = 60_000;

/** True when a process with this pid is running (EPERM = running but not ours). */
export function pidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err.code === 'EPERM';
  }
}

export class LockHeldError extends Error {
  constructor(holder, file) {
    const who = `pid ${holder.pid ?? '?'}${holder.jobId ? `, job ${holder.jobId}` : ''}`;
    const when = holder.at ? `, since ${holder.at}` : '';
    super(`another riso render is running (${who}${when}); wait for it, or delete ${path.basename(file)} if that process is gone`);
    this.name = 'LockHeldError';
    this.holder = Object.freeze({ ...holder });
  }
}

function readHolder(file, now) {
  try {
    return { ...JSON.parse(fs.readFileSync(file, 'utf8')), readable: true };
  } catch {
    let age = Infinity;
    try { age = now - fs.statSync(file).mtimeMs; } catch { /* gone meanwhile */ }
    return { readable: false, young: age < UNREADABLE_GRACE_MS };
  }
}

/**
 * Take the lock or throw LockHeldError.
 * Returns release(): removes the file only while it is still ours.
 * deps (tests): alive(pid), now(), pid.
 *
 * @param {string} dir  - the scratch directory that holds the lock file
 * @param {{ jobId?: string }} [opts]
 * @param {{ alive?: (pid:number)=>boolean, now?: ()=>number, pid?: number }} [deps]
 */
export function acquireRenderLock(dir, { jobId = null } = {}, deps = {}) {
  const alive = deps.alive ?? pidAlive;
  const now = deps.now ?? Date.now;
  const pid = deps.pid ?? process.pid;
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, LOCK_NAME);
  const body = JSON.stringify({ pid, jobId, at: new Date(now()).toISOString() });

  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      fs.writeFileSync(file, body, { flag: 'wx' });
      return function release() {
        const holder = readHolder(file, now());
        if (holder.readable && holder.pid === pid && holder.jobId === jobId) {
          fs.rmSync(file, { force: true });
        }
      };
    } catch (err) {
      if (err.code !== 'EEXIST') throw err;
    }
    const holder = readHolder(file, now());
    const held = holder.readable ? alive(holder.pid) : holder.young;
    if (held) throw new LockHeldError(holder, file);
    fs.rmSync(file, { force: true });   // stale: its process is gone (or file stayed unreadable past grace)
  }
  throw new LockHeldError(readHolder(file, now()), file);  // someone took it between our remove and retry
}
