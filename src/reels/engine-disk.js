// R3-PORT: the disk guard of the reel engine (plan section 3).
//
// 1. A budget check BEFORE a job starts: windows to render x size per window + the assembled video + 50 MB on the drive of the
//    scratch folder, plus the finished video on the drive of data/media. After that, 600 MB (the engine's own floor, or more
//    when the settings ask for more) must still be free on EVERY drive involved, and on the system drive (the live app lives
//    there) even when the engine writes nothing to it. A refusal is plain English: "Not enough free space on C: (989 MB free,
//    needs 1009 MB). Plug in D: or free space." A free-space reading that fails or makes no sense also refuses (fail closed).
// 2. A clean-up of OTHER reels' caches in the scratch folder, least recently used first, never the current reel, never a
//    folder that holds a link, never a folder that is not recognisably a reel folder (it has a win, project or make folder and
//    an engine reel id as its name), never anything outside the scratch folder.
//    `markReelUsed` must be called by the job at its start: window files are read, not written, on a cache hit, so only
//    the job knows a reel was used.
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../config.js';
import { AppError, invalid } from '../core/errors.js';

export const DISK = Object.freeze({
  segmentSeconds: 8, // absolute windows: window k = [8k, 8k + 8) s
  windowMB: Object.freeze({ full: 9.7, preview: 3 }), // measured (full) and estimated (preview) size of one cached window
  marginMB: 50, // the snapshot, logs and slack
  floorMB: 600, // the engine's own rule: it refuses to start with less than this free
});

const MB = 1024 * 1024;
const MAX_REEL_SECONDS = 900; // the same limit as the spec schema (engine-spec.js maxDurationS)
const isNumber = (v) => typeof v === 'number' && Number.isFinite(v);

/** Number of 8 s windows a reel of this length has. */
export function windowCount(durationS) {
  if (!isNumber(durationS) || durationS <= 0 || durationS > MAX_REEL_SECONDS) throw invalid(`The reel length must be more than 0 and at most ${MAX_REEL_SECONDS} seconds`);
  return Math.max(1, Math.ceil(durationS / DISK.segmentSeconds));
}

/**
 * The MB a job needs. scratchMB: windows to render + the assembled video + the margin + the snapshot of the reel's files
 * (snapshotMB: its size when known, 0 when not; the margin still covers the unknown). mediaMB: the finished video (a full
 * job only; a preview is not filed). totalMB: both on one drive = windows + 2 x video + margin (the plan's formula).
 */
export function estimateNeedMB({ windowsToRender, perWindowMB, videoMB, keepFinal = true, snapshotMB = 0 } = {}) {
  if (!Number.isInteger(windowsToRender) || windowsToRender < 0) throw invalid('The number of windows to render must be a whole number, 0 or more');
  if (!isNumber(perWindowMB) || perWindowMB < 0) throw invalid('The size of a window must be a number, 0 or more');
  if (!isNumber(videoMB) || videoMB < 0) throw invalid('The size of the video must be a number, 0 or more');
  if (typeof keepFinal !== 'boolean') throw invalid('keepFinal must be yes or no');
  if (!isNumber(snapshotMB) || snapshotMB < 0) throw invalid('The size of the snapshot must be a number, 0 or more');
  const scratch = windowsToRender * perWindowMB + videoMB + DISK.marginMB + snapshotMB;
  const media = keepFinal ? videoMB : 0;
  return Object.freeze({ scratchMB: Math.ceil(scratch), mediaMB: Math.ceil(media), totalMB: Math.ceil(scratch + media) });
}

const label = (dir) => {
  const root = path.parse(path.resolve(dir)).root;
  return root.length > 1 ? root.replace(/[\\/]+$/, '').toUpperCase() : root;
};

const unreadable = (dir) => new AppError('engine_disk_unreadable', `Could not read the free space on ${label(dir)}. Check that the drive is plugged in.`, { status: 500, retryable: false, hint: 'Plug in the drive named in the message, or change the scratch folder.' });

/** Whole MB free for the drive of `dir` (the nearest folder that exists is asked). Throws engine_disk_unreadable. */
export function freeMBOf(dir, { statfs = fs.statfsSync, exists = fs.existsSync } = {}) {
  let cur = path.resolve(dir);
  while (!exists(cur)) {
    const up = path.dirname(cur);
    if (up === cur) throw unreadable(dir);
    cur = up;
  }
  try {
    const s = statfs(cur);
    const free = Math.floor((Number(s.bavail) * Number(s.bsize)) / MB);
    if (Number.isFinite(free) && free >= 0) return free;
  } catch {
    // falls through to the one plain message below
  }
  throw unreadable(dir);
}

function systemDirDefault() {
  return process.env.SystemDrive ? `${process.env.SystemDrive}\\` : path.parse(paths.data).root;
}

function read(freeMB, dir) {
  let free;
  try {
    free = freeMB(dir);
  } catch {
    throw unreadable(dir);
  }
  if (!isNumber(free) || free < 0) throw unreadable(dir);
  return Math.floor(free);
}

/**
 * The budget of one job against the free space of every drive it touches. Returns a frozen report
 * { ok, estimate, drives: [{ drive, freeMB, needMB, requiredMB, ok }], message }; `message` is '' when ok.
 * `freeMB(dir)` is injectable for tests. minFreeDiskMB can never be below the engine's own 600 MB.
 */
export function checkDiskBudget({ scratchDir, mediaDir = paths.media, systemDir = systemDirDefault(), minFreeDiskMB, freeMB = freeMBOf, ...need } = {}) {
  if (!Number.isInteger(minFreeDiskMB) || minFreeDiskMB < DISK.floorMB) throw invalid(`The free space to keep must be a whole number, ${DISK.floorMB} MB or more`);
  for (const dir of [scratchDir, mediaDir, systemDir]) if (typeof dir !== 'string' || dir === '') throw invalid('The scratch, media and system folders must be given');
  const estimate = estimateNeedMB(need);
  // Every folder is read on its own, the system drive too: a folder mounted from another volume shares a drive letter but not free
  // space. The needs of the folders on one drive letter add up; the LOWEST reading among them is the free space that counts.
  const wanted = new Map(); // drive -> { drive, needMB, free }, in the order scratch, media, system
  for (const [dir, mb] of [[scratchDir, estimate.scratchMB], [mediaDir, estimate.mediaMB], [systemDir, 0]]) {
    const key = label(dir).toLowerCase();
    const known = wanted.get(key);
    const free = read(freeMB, dir);
    wanted.set(key, known ? { ...known, needMB: known.needMB + mb, free: Math.min(known.free, free) } : { drive: label(dir), needMB: mb, free });
  }
  const drives = [...wanted.values()].map(({ drive, needMB, free }) => Object.freeze({ drive, freeMB: free, needMB, requiredMB: needMB + minFreeDiskMB, ok: free - needMB >= minFreeDiskMB }));
  const bad = drives.find((d) => !d.ok);
  const onSystemDrive = bad && bad.drive === label(systemDir) && bad.drive === label(scratchDir);
  const message = bad ? `Not enough free space on ${bad.drive} (${bad.freeMB} MB free, needs ${bad.requiredMB} MB). ${onSystemDrive ? 'Plug in D: or free space.' : `Free some space on ${bad.drive}.`}` : '';
  return Object.freeze({ ok: !bad, estimate, drives: Object.freeze(drives), message });
}

function lowDisk(report) {
  return new AppError('engine_low_disk', report.message, { status: 507, retryable: false, details: { drives: report.drives }, hint: 'Free some disk space and try again.' });
}

/** checkDiskBudget, but a refusal is thrown as engine_low_disk; returns the report when the job fits. */
export function assertDiskBudget(opts) {
  const report = checkDiskBudget(opts);
  if (!report.ok) throw lowDisk(report);
  return report;
}

// ---- other reels' caches ----

const REEL_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const DEVICE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;
const MARKERS = ['win', 'project', 'make', 'runs']; // runs/: the exact range previews (Slice 1A) count toward the cache limit too
const MAX_ENTRIES = 100_000;

/** The engine's rule for a reel id (= the name of its folder under the scratch folder). */
export const isReelId = (s) => typeof s === 'string' && REEL_ID.test(s) && !s.includes('..') && !s.endsWith('.') && !DEVICE.test(s);

const lstatOrNull = (p) => {
  try {
    return fs.lstatSync(p);
  } catch {
    return null;
  }
};

/** Total bytes of the files under dir, and whether it is safe to remove (no link of any kind, not absurdly many entries). */
function measure(dir) {
  const stack = [dir];
  let bytes = 0;
  let seen = 0;
  while (stack.length) {
    const cur = stack.pop();
    let entries;
    try {
      entries = fs.readdirSync(cur, { withFileTypes: true });
    } catch {
      return { bytes, safe: false };
    }
    for (const e of entries) {
      seen += 1;
      if (seen > MAX_ENTRIES || e.isSymbolicLink() || !(e.isDirectory() || e.isFile())) return { bytes, safe: false };
      const full = path.join(cur, e.name);
      if (e.isDirectory()) stack.push(full);
      else bytes += lstatOrNull(full)?.size ?? 0;
    }
  }
  return { bytes, safe: true };
}

/** The reel folders directly under the scratch folder: { name, dir, bytes, lastUsedMs, safe }. Anything else is ignored. */
function reelFolders(scratchDir) {
  let entries;
  try {
    entries = fs.readdirSync(scratchDir, { withFileTypes: true });
  } catch {
    return [];
  }
  const found = [];
  for (const e of entries) {
    if (!e.isDirectory() || e.isSymbolicLink() || !isReelId(e.name)) continue;
    const dir = path.join(scratchDir, e.name);
    const marked = MARKERS.filter((m) => lstatOrNull(path.join(dir, m))?.isDirectory());
    if (!marked.length) continue;
    const times = [dir, ...marked.map((m) => path.join(dir, m))].map((p) => lstatOrNull(p)?.mtimeMs ?? 0);
    found.push({ name: e.name, dir, lastUsedMs: Math.max(...times), ...measure(dir) });
  }
  return found;
}

const sameName = (a, b) => a.toLowerCase() === b.toLowerCase();
const leastRecentlyUsed = (a, b) => a.lastUsedMs - b.lastUsedMs || (a.name < b.name ? -1 : 1);

/** Remove one measured reel folder after looking at it again: still a real folder, still directly under the scratch folder. */
function removeReel(scratchDir, folder, rm = fs.rmSync) {
  const st = lstatOrNull(folder.dir);
  if (!st || st.isSymbolicLink() || !st.isDirectory() || path.dirname(path.resolve(folder.dir)) !== path.resolve(scratchDir)) return false;
  try {
    rm(folder.dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  } catch {
    return false; // a file is held (a virus scanner, an outside tool): this folder stays and the next one is tried
  }
  return true;
}

// A cache folder used in the last 30 minutes may be in use by a render started outside the app, which the app cannot see.
// It is kept, unless the caller holds the render lock (then nobody else can be using it).
const RECENT_MS = 30 * 60 * 1000;
function removable(folders, keepReelId, { lockHeld, now }) {
  return folders
    .filter((x) => x.safe && !sameName(x.name, keepReelId) && (lockHeld || now - x.lastUsedMs >= RECENT_MS))
    .sort(leastRecentlyUsed);
}

function checkPrune(keepReelId, cacheMaxMB) {
  if (!isReelId(keepReelId)) throw invalid('The current reel id is not a valid reel id');
  if (!isNumber(cacheMaxMB) || cacheMaxMB < 0) throw invalid('The cache size limit must be a number, 0 or more');
}

/** Mark a reel folder as used now (its mtime), so the clean-up knows the least recently used one. false when there is no such folder. */
export function markReelUsed(scratchDir, reelId, { now = Date.now() } = {}) {
  if (!isReelId(reelId)) throw invalid('That is not a valid reel id');
  const dir = path.join(scratchDir, reelId);
  const st = lstatOrNull(dir);
  if (!st || st.isSymbolicLink() || !st.isDirectory()) return false;
  fs.utimesSync(dir, new Date(now), new Date(now));
  return true;
}

/**
 * Remove OTHER reels' folders, least recently used first, until what is left is at most `cacheMaxMB`. A folder used in the
 * last 30 minutes is kept unless `lockHeld` (the caller holds the render lock). A folder that cannot be removed is skipped.
 * Returns { removed: [names], failed: [names], freedMB, keptMB }. `now` and `_rm` are for tests.
 */
export function pruneOtherReels({ scratchDir, keepReelId, cacheMaxMB, lockHeld = false, now = Date.now(), _rm = fs.rmSync }) {
  checkPrune(keepReelId, cacheMaxMB);
  const folders = reelFolders(scratchDir);
  let total = folders.reduce((sum, f) => sum + f.bytes, 0);
  let freed = 0;
  const removed = [];
  const failed = [];
  for (const f of removable(folders, keepReelId, { lockHeld, now })) {
    if (total / MB <= cacheMaxMB) break;
    if (!removeReel(scratchDir, f, _rm)) {
      failed.push(f.name);
      continue;
    }
    total -= f.bytes;
    freed += f.bytes;
    removed.push(f.name);
  }
  return Object.freeze({ removed: Object.freeze(removed), failed: Object.freeze(failed), freedMB: freed / MB, keptMB: total / MB });
}

/**
 * assertDiskBudget with a second chance: when the job does not fit, other reels' folders are removed one at a time,
 * least recently used first, and the budget is checked again after each, until it fits or none is left to remove.
 * `prune: false` removes nothing. Folders used in the last 30 minutes are kept unless `lockHeld`; one that cannot be removed is
 * skipped. Returns { report, pruned: [names] }; throws engine_low_disk when it still does not fit.
 */
export function ensureDiskBudget({ keepReelId, prune = true, lockHeld = false, now = Date.now(), _rm = fs.rmSync, ...budget }) {
  checkPrune(keepReelId, 0);
  let report = checkDiskBudget(budget);
  const pruned = [];
  if (!report.ok && prune) {
    for (const f of removable(reelFolders(budget.scratchDir), keepReelId, { lockHeld, now })) {
      if (!removeReel(budget.scratchDir, f, _rm)) continue;
      pruned.push(f.name);
      report = checkDiskBudget(budget);
      if (report.ok) break;
    }
  }
  if (!report.ok) throw lowDisk(report);
  return Object.freeze({ report, pruned: Object.freeze(pruned) });
}
