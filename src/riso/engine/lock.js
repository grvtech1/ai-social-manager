// Phase 3A: render lock for riso jobs.
// The lock file is <scratchDir>/render.lock, with JSON {pid, jobId, at}.
// This is the same file and shape as _riso/render-lock.mjs so CLI renders
// and app renders never overlap (they both refuse when the lock is held).
//
// Open with 'wx' (exclusive create): if the file already exists the write fails,
// and we either take over (stale pid) or throw LockHeldError.
//
// NOTE (Phase 3B): _riso/render.mjs acquires the same lock itself.
// Phase 3B must decide a single owner (app vs CLI) so they never race.
import fs from 'node:fs';
import path from 'node:path';
import { stripAbsPaths } from '../../core/strip-paths.js';

export const LOCK_NAME = 'render.lock';

/** Grace period: a lock file being written right now may be empty for a moment. */
const UNREADABLE_GRACE_MS = 60_000;

/** Pattern for safe jobId values (alphanumeric + _ - up to 64 chars). */
const JOB_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

/** Loose ISO 8601 datetime pattern. */
const ISO_RE = /^\d{4}-\d{2}-\d{2}T[\d:.Z+\-]+$/;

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
    // L3: validate jobId and at before including in message to prevent injection
    const rawJobId = holder.jobId;
    const rawAt = holder.at;
    const safeJobId = typeof rawJobId === 'string' && JOB_ID_RE.test(rawJobId) ? rawJobId : 'unknown';
    const safeAt = typeof rawAt === 'string' && ISO_RE.test(rawAt) ? rawAt : 'unknown';
    const who = `pid ${Number.isInteger(holder.pid) ? holder.pid : '?'}${safeJobId !== 'unknown' ? `, job ${safeJobId}` : ''}`;
    const when = safeAt !== 'unknown' ? `, since ${safeAt}` : '';
    super(stripAbsPaths(
      `another riso render is running (${who}${when}); wait for it, or delete ${path.basename(file || LOCK_NAME)} if that process is gone`,
    ));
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

/** Wrap a raw fs error so abs paths are stripped and code is preserved. */
function boundaryError(err) {
  if (err instanceof LockHeldError) return err;
  const msg = stripAbsPaths(err.message || String(err));
  const e = new Error(msg);
  e.code = err.code;
  return e;
}

/**
 * Take the lock or throw LockHeldError.
 * Returns release(): removes the file only while it is still ours.
 *
 * L1: stale-lock takeover uses rename (atomic) to avoid a race where two callers
 * both remove the stale lock and one overwrites the other's fresh lock.
 *
 * deps (tests): alive(pid), now(), pid.
 *
 * @param {string} dir  - the scratch directory that holds the lock file
 * @param {{ jobId?: string }} [opts]
 * @param {{ alive?: (pid:number)=>boolean, now?: ()=>number, pid?: number }} [deps]
 */
export function acquireRenderLock(dir, { jobId = null } = {}, deps = {}) {
  try {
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

    // File exists: check if it's stale or live
    const holder = readHolder(file, now());
    const held = holder.readable ? alive(holder.pid) : holder.young;

    if (held) throw new LockHeldError(holder, file);

    // Stale: rename to a unique temp (atomic — only one caller wins).
    const temp = path.join(dir, `render.lock.removing-${pid}-${now()}`);
    try {
      fs.renameSync(file, temp);
    } catch (renameErr) {
      if (renameErr.code === 'ENOENT') {
        continue; // another caller already renamed/removed it — retry wx
      }
      throw renameErr;
    }
    // Re-read the renamed file to decide what to do with it
    const reread = readHolder(temp, now());
    if (!reread.readable) {
      // Empty or corrupt: could be A's new lock that is mid-write.
      // Treat as held — attempt to put it back using linkSync (EEXIST-safe: won't clobber C).
      try {
        fs.linkSync(temp, file);
        fs.unlinkSync(temp);
      } catch (putBackErr) {
        try { fs.unlinkSync(temp); } catch { /* ignore */ }
        if (putBackErr.code !== 'EEXIST') throw putBackErr;
        // EEXIST: C already took the lock — temp cleaned up, fall through to throw
      }
      throw new LockHeldError(readHolder(file, now()), file);
    }
    if (alive(reread.pid)) {
      // Lock was live — do NOT put it back with renameSync (would clobber C if they took it).
      // Just clean up temp and throw.
      try { fs.unlinkSync(temp); } catch { /* ignore */ }
      throw new LockHeldError(readHolder(file, now()), file);
    }
    // Stale and readable: clean up and retry
    try { fs.unlinkSync(temp); } catch { /* ignore */ }
    // Loop continues: attempt 1 will try wx again
  }

  throw new LockHeldError(readHolder(file, now()), file);
  } catch (err) {
    throw boundaryError(err);
  }
}
