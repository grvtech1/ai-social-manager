// R3-PORT-2: the disk guard of the reel engine (src/reels/engine-disk.js).
// Proves: the budget maths, the refusal below the floor (600 MB on the system drive and on the drive that gets
// the files) in plain English, a free-space reading that fails closed, and an LRU clean-up of OTHER reels'
// caches that never touches the current reel, links, folders it does not recognise, or anything outside the scratch folder.
import './env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DISK, windowCount, estimateNeedMB, freeMBOf, checkDiskBudget, assertDiskBudget, isReelId, markReelUsed, pruneOtherReels, ensureDiskBudget } from '../src/reels/engine-disk.js';

function tmpDir(t) {
  const base = process.env.ASM_TEST_RUN_DIR || os.tmpdir();
  const dir = fs.mkdtempSync(path.join(base, 'eng-disk-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }));
  return dir;
}

const free = (map) => (dir) => {
  const key = path.parse(path.resolve(dir)).root.slice(0, 2).toUpperCase();
  if (!(key in map)) throw new Error(`no such drive ${key}`);
  return map[key];
};

// The Bijli numbers of the plan: 11 windows of 9.7 MB, an 81 s video of about 126 MB.
const BIJLI = { windowsToRender: 11, perWindowMB: 9.7, videoMB: 126, keepFinal: true, minFreeDiskMB: 600 };
const onC = { scratchDir: 'C:\\app\\data\\tmp\\reel-engine', mediaDir: 'C:\\app\\data\\media', systemDir: 'C:\\' };
const win = { skip: process.platform !== 'win32' ? 'drive letters' : false };

// ---- the maths ----

test('the constants match the plan: 8 s windows, 9.7 MB full and 3 MB preview, 50 MB margin, a 600 MB floor', () => {
  assert.equal(DISK.segmentSeconds, 8);
  assert.deepEqual({ ...DISK.windowMB }, { full: 9.7, preview: 3 });
  assert.equal(DISK.marginMB, 50);
  assert.equal(DISK.floorMB, 600);
  assert.ok(Object.isFrozen(DISK) && Object.isFrozen(DISK.windowMB));
});

test('windowCount: absolute 8 s windows, rounded up; bad durations are refused', () => {
  assert.equal(windowCount(81.3), 11);
  assert.equal(windowCount(8), 1);
  assert.equal(windowCount(8.01), 2);
  assert.equal(windowCount(0.5), 1);
  assert.equal(windowCount(900), 113);
  for (const bad of [0, -1, Number.NaN, Infinity, '81', null, undefined, 901]) assert.throws(() => windowCount(bad), (err) => err.code === 'validation_failed', String(bad));
});

test('estimateNeedMB: windows + the assembled video + the margin on the scratch drive; the final video on the media drive', () => {
  const full = estimateNeedMB(BIJLI);
  assert.equal(full.scratchMB, Math.ceil(11 * 9.7 + 126 + 50));
  assert.equal(full.mediaMB, 126);
  assert.equal(full.totalMB, Math.ceil(11 * 9.7 + 2 * 126 + 50), 'the plan formula: windows + 2 x video + 50');
  const preview = estimateNeedMB({ ...BIJLI, keepFinal: false, perWindowMB: 3 });
  assert.equal(preview.mediaMB, 0);
  assert.equal(preview.totalMB, preview.scratchMB);
  const cached = estimateNeedMB({ ...BIJLI, windowsToRender: 0 });
  assert.equal(cached.scratchMB, 126 + 50);
  for (const bad of [{ windowsToRender: -1 }, { windowsToRender: 1.5 }, { perWindowMB: -1 }, { perWindowMB: Number.NaN }, { videoMB: Infinity }, { videoMB: '126' }]) {
    assert.throws(() => estimateNeedMB({ ...BIJLI, ...bad }), (err) => err.code === 'validation_failed', JSON.stringify(bad));
  }
});

// ---- the floor ----

test('Bijli on a C: with 989 MB free is refused, with the plain message of the plan', win, () => {
  const report = checkDiskBudget({ ...BIJLI, ...onC, freeMB: free({ 'C:': 989 }) });
  assert.equal(report.ok, false);
  assert.equal(report.message, 'Not enough free space on C: (989 MB free, needs 1009 MB). Plug in D: or free space.');
  assert.deepEqual(report.drives.map((d) => [d.drive, d.freeMB, d.needMB, d.requiredMB, d.ok]), [['C:', 989, 409, 1009, false]]);
  assert.throws(() => assertDiskBudget({ ...BIJLI, ...onC, freeMB: free({ 'C:': 989 }) }), (err) => {
    assert.equal(err.name, 'AppError');
    assert.equal(err.code, 'engine_low_disk');
    assert.equal(err.message, report.message);
    assert.equal(err.retryable, false);
    assert.ok(!JSON.stringify(err.details).includes('app\\data'), 'no folder names in the details');
    return true;
  });
});

test('the floor is exact: free - need >= 600 passes, one MB less is refused', win, () => {
  assert.equal(checkDiskBudget({ ...BIJLI, ...onC, freeMB: free({ 'C:': 1009 }) }).ok, true);
  assert.equal(checkDiskBudget({ ...BIJLI, ...onC, freeMB: free({ 'C:': 1008 }) }).ok, false);
  assert.equal(assertDiskBudget({ ...BIJLI, ...onC, freeMB: free({ 'C:': 1009 }) }).ok, true, 'assert returns the report when fine');
});

test('scratch on D: needs room on D: AND the final video must still leave 600 MB on C:', win, () => {
  const where = { scratchDir: 'D:\\reel-scratch', mediaDir: 'C:\\app\\data\\media', systemDir: 'C:\\' };
  assert.equal(checkDiskBudget({ ...BIJLI, ...where, freeMB: free({ 'C:': 800, 'D:': 50_000 }) }).ok, true);
  const lowC = checkDiskBudget({ ...BIJLI, ...where, freeMB: free({ 'C:': 700, 'D:': 50_000 }) });
  assert.equal(lowC.ok, false);
  assert.equal(lowC.message, 'Not enough free space on C: (700 MB free, needs 726 MB). Free some space on C:.');
  const lowD = checkDiskBudget({ ...BIJLI, ...where, freeMB: free({ 'C:': 5000, 'D:': 800 }) });
  assert.equal(lowD.ok, false);
  assert.match(lowD.message, /^Not enough free space on D: \(800 MB free, needs 883 MB\)\. /);
  assert.doesNotMatch(lowD.message, /Plug in D:/, 'it does not tell you to plug in the drive that is already there');
  assert.match(lowC.message, /Free some space on C:.$/, 'the scratch is already on D:, so the advice is to free space on C:');
  assert.deepEqual(lowD.drives.map((d) => d.drive).sort(), ['C:', 'D:']);
});

test('the system drive keeps its 600 MB floor even when the engine writes nothing there', win, () => {
  const where = { scratchDir: 'D:\\s', mediaDir: 'D:\\media', systemDir: 'C:\\' };
  assert.equal(checkDiskBudget({ ...BIJLI, ...where, freeMB: free({ 'C:': 600, 'D:': 50_000 }) }).ok, true);
  const low = checkDiskBudget({ ...BIJLI, ...where, freeMB: free({ 'C:': 599, 'D:': 50_000 }) });
  assert.equal(low.ok, false);
  assert.equal(low.message, 'Not enough free space on C: (599 MB free, needs 600 MB). Free some space on C:.');
});

test('preview needs less; a bigger floor from the settings is honoured', win, () => {
  const preview = { ...BIJLI, perWindowMB: 3, keepFinal: false };
  assert.equal(checkDiskBudget({ ...preview, ...onC, freeMB: free({ 'C:': 989 }) }).ok, true);
  assert.equal(checkDiskBudget({ ...preview, ...onC, minFreeDiskMB: 900, freeMB: free({ 'C:': 989 }) }).ok, false);
});

test('the floor can never be set below the engine\'s own 600 MB, and bad inputs are refused', () => {
  for (const minFreeDiskMB of [0, 599, -5, Number.NaN, '600', undefined]) {
    assert.throws(() => checkDiskBudget({ ...BIJLI, ...onC, minFreeDiskMB, freeMB: () => 99999 }), (err) => err.code === 'validation_failed', String(minFreeDiskMB));
  }
});

test('a reading that fails, or gives nonsense, refuses (fail closed) in plain words', win, () => {
  for (const reading of [() => { throw new Error('boom'); }, () => Number.NaN, () => -1, () => Infinity, () => '9000', () => undefined]) {
    assert.throws(() => assertDiskBudget({ ...BIJLI, ...onC, freeMB: reading }), (err) => err.code === 'engine_disk_unreadable' && /C:/.test(err.message) && !/boom/.test(err.message), String(reading));
  }
});

test('freeMBOf reads the nearest folder that exists and returns whole MB; a missing drive is a plain refusal', (t) => {
  const dir = tmpDir(t);
  const here = freeMBOf(path.join(dir, 'not', 'made', 'yet'));
  assert.ok(Number.isInteger(here) && here > 0, String(here));
  const fake = freeMBOf(path.join(dir, 'x'), { statfs: () => ({ bavail: 3000, bsize: 1048576 + 1 }) });
  assert.equal(fake, 3000);
  assert.throws(() => freeMBOf('Q:\\nothing\\here', { exists: () => false }), (err) => err.code === 'engine_disk_unreadable');
});

// ---- reel folders and the clean-up ----

const MB = 1024 * 1024;

function reelFolder(scratch, name, { mb = 1, daysOld = 0, sub = 'win' } = {}) {
  const dir = path.join(scratch, name);
  fs.mkdirSync(path.join(dir, sub), { recursive: true });
  fs.writeFileSync(path.join(dir, sub, 'w00-aaaa.mp4'), Buffer.alloc(Math.round(mb * MB), 1));
  const when = new Date(Date.now() - daysOld * 86_400_000);
  fs.utimesSync(path.join(dir, sub), when, when);
  fs.utimesSync(dir, when, when);
  return dir;
}

const exists = (scratch, name) => fs.existsSync(path.join(scratch, name));

test('isReelId: the engine\'s folder-name rule', () => {
  for (const ok of ['bijli', 'reel-1.v2', 'A_b-c.d', 'a'.repeat(64), '0x']) assert.equal(isReelId(ok), true, ok);
  for (const bad of ['', '.hidden', '-x', '_x', 'a b', 'a/b', 'a\\b', '..', 'a..b', 'x.', 'con', 'NUL', 'com1', 'lpt3.txt', 'a'.repeat(65), 'a:b', 5, null, undefined]) assert.equal(isReelId(bad), false, String(bad));
});

test('markReelUsed touches the reel folder (so LRU knows) and refuses a name that is not a reel id', (t) => {
  const scratch = tmpDir(t);
  const dir = reelFolder(scratch, 'bijli', { daysOld: 10 });
  const before = fs.statSync(dir).mtimeMs;
  assert.equal(markReelUsed(scratch, 'bijli', { now: Date.now() }), true);
  assert.ok(fs.statSync(dir).mtimeMs > before + 86_400_000);
  assert.equal(markReelUsed(scratch, 'not-there'), false);
  for (const bad of ['..', '../x', 'a/b', '']) assert.throws(() => markReelUsed(scratch, bad), (err) => err.code === 'validation_failed', bad);
});

test('pruneOtherReels removes the least recently used OTHER reels until the total is within the cap', (t) => {
  const scratch = tmpDir(t);
  reelFolder(scratch, 'reel-new', { daysOld: 1 });
  reelFolder(scratch, 'reel-old', { daysOld: 30 });
  reelFolder(scratch, 'reel-mid', { daysOld: 10 });
  reelFolder(scratch, 'reel-cur', { daysOld: 99 }); // the oldest, but it is the one in use
  const none = pruneOtherReels({ scratchDir: scratch, keepReelId: 'reel-cur', cacheMaxMB: 4.5 });
  assert.deepEqual(none.removed, [], '4 MB in 4 folders is within 4.5 MB');
  const r = pruneOtherReels({ scratchDir: scratch, keepReelId: 'reel-cur', cacheMaxMB: 2.5 });
  assert.deepEqual(r.removed, ['reel-old', 'reel-mid']);
  assert.ok(r.freedMB >= 2 && r.freedMB < 2.1, String(r.freedMB));
  assert.ok(r.keptMB >= 1.9 && r.keptMB < 2.1, String(r.keptMB));
  assert.deepEqual(['reel-cur', 'reel-new'].map((n) => exists(scratch, n)), [true, true]);
  assert.deepEqual(['reel-old', 'reel-mid'].map((n) => exists(scratch, n)), [false, false]);
});

test('the current reel is never removed, even when it alone is over the cap; the match ignores case', (t) => {
  const scratch = tmpDir(t);
  reelFolder(scratch, 'Reel-Cur', { mb: 3, daysOld: 50 });
  reelFolder(scratch, 'other', { mb: 1, daysOld: 5 });
  const r = pruneOtherReels({ scratchDir: scratch, keepReelId: 'reel-cur', cacheMaxMB: 0 });
  assert.deepEqual(r.removed, ['other']);
  assert.equal(exists(scratch, 'Reel-Cur'), true);
});

test('a project snapshot or make folder marks a reel folder too; unknown folders, odd names and files are left alone and not counted', (t) => {
  const scratch = tmpDir(t);
  reelFolder(scratch, 'with-project', { sub: 'project', daysOld: 40 });
  reelFolder(scratch, 'with-make', { sub: 'make', daysOld: 30 });
  fs.mkdirSync(path.join(scratch, 'plain-folder'));
  fs.writeFileSync(path.join(scratch, 'plain-folder', 'big.bin'), Buffer.alloc(3 * MB));
  reelFolder(scratch, '.hidden', { daysOld: 60 });
  reelFolder(scratch, 'has space', { daysOld: 60 });
  fs.writeFileSync(path.join(scratch, 'stray.mp4'), Buffer.alloc(3 * MB));
  const r = pruneOtherReels({ scratchDir: scratch, keepReelId: 'zzz', cacheMaxMB: 0 });
  assert.deepEqual(r.removed, ['with-project', 'with-make']);
  for (const kept of ['plain-folder', '.hidden', 'has space', 'stray.mp4']) assert.equal(exists(scratch, kept), true, kept);
});

test('a reel folder that is a link, or has a link inside, is never removed and never followed', (t) => {
  const scratch = tmpDir(t);
  const elsewhere = tmpDir(t);
  reelFolder(elsewhere, 'precious', { daysOld: 0 });
  const links = [];
  try {
    fs.symlinkSync(path.join(elsewhere, 'precious'), path.join(scratch, 'linked-reel'), 'junction');
    links.push(path.join(scratch, 'linked-reel'));
    reelFolder(scratch, 'has-inner-link', { daysOld: 90 });
    fs.symlinkSync(elsewhere, path.join(scratch, 'has-inner-link', 'project'), 'junction');
    links.push(path.join(scratch, 'has-inner-link', 'project'));
  } catch (err) {
    for (const l of links) fs.unlinkSync(l);
    t.skip(`no junctions here (${err.code})`);
    return;
  }
  try {
    const r = pruneOtherReels({ scratchDir: scratch, keepReelId: 'zzz', cacheMaxMB: 0 });
    assert.deepEqual(r.removed, []);
    assert.equal(fs.existsSync(path.join(elsewhere, 'precious', 'win', 'w00-aaaa.mp4')), true, 'the target of a junction is untouched');
    assert.equal(exists(scratch, 'has-inner-link'), true);
    assert.equal(fs.existsSync(path.join(elsewhere, 'precious')), true);
  } finally {
    for (const l of links) fs.unlinkSync(l);
  }
});

test('nothing outside the scratch folder is touched, and a missing scratch folder is simply nothing to do', (t) => {
  const base = tmpDir(t);
  const scratch = path.join(base, 'scratch');
  fs.mkdirSync(scratch);
  reelFolder(base, 'scratch-evil', { daysOld: 90 });
  reelFolder(base, 'sibling', { daysOld: 90 });
  reelFolder(scratch, 'inside', { daysOld: 90 });
  const r = pruneOtherReels({ scratchDir: scratch, keepReelId: 'x', cacheMaxMB: 0 });
  assert.deepEqual(r.removed, ['inside']);
  assert.equal(exists(base, 'scratch-evil'), true);
  assert.equal(exists(base, 'sibling'), true);
  assert.deepEqual(pruneOtherReels({ scratchDir: path.join(base, 'nope'), keepReelId: 'x', cacheMaxMB: 0 }).removed, []);
  for (const bad of [{ cacheMaxMB: -1 }, { cacheMaxMB: Number.NaN }, { keepReelId: '../x' }, { keepReelId: '' }]) {
    assert.throws(() => pruneOtherReels({ scratchDir: scratch, keepReelId: 'x', cacheMaxMB: 0, ...bad }), (err) => err.code === 'validation_failed', JSON.stringify(bad));
  }
});

test('ensureDiskBudget: fine = nothing removed; short = remove other reels oldest first, one at a time, and stop as soon as it fits', win, (t) => {
  const scratch = tmpDir(t);
  for (const [name, days] of [['r-a', 30], ['r-b', 20], ['r-c', 10]]) reelFolder(scratch, name, { daysOld: days });
  const reading = () => 700 + 400 * (3 - fs.readdirSync(scratch).length); // each removed folder gives 400 MB back
  const input = { ...BIJLI, scratchDir: scratch, mediaDir: scratch, systemDir: scratch, keepReelId: 'zzz', freeMB: reading, minFreeDiskMB: 600 };
  const small = { windowsToRender: 0, perWindowMB: 9.7, videoMB: 0, keepFinal: false };
  const fits = ensureDiskBudget({ ...input, ...small });
  assert.deepEqual(fits.pruned, []);
  assert.equal(fits.report.ok, true);
  // need = 409 MB: 700 free is short; one folder removed gives 1100 >= 1009
  const r = ensureDiskBudget(input);
  assert.deepEqual(r.pruned, ['r-a']);
  assert.equal(r.report.ok, true);
  assert.deepEqual(['r-a', 'r-b', 'r-c'].map((n) => exists(scratch, n)), [false, true, true]);
});

test('ensureDiskBudget: when removing every other reel is still not enough it refuses; prune:false removes nothing', win, (t) => {
  const scratch = tmpDir(t);
  reelFolder(scratch, 'r-a', { daysOld: 30 });
  reelFolder(scratch, 'r-cur', { daysOld: 20 });
  const input = { ...BIJLI, scratchDir: scratch, mediaDir: scratch, systemDir: scratch, keepReelId: 'r-cur', freeMB: () => 500 };
  assert.throws(() => ensureDiskBudget({ ...input, prune: false }), (err) => err.code === 'engine_low_disk');
  assert.equal(exists(scratch, 'r-a'), true, 'prune:false removes nothing');
  assert.throws(() => ensureDiskBudget(input), (err) => err.code === 'engine_low_disk' && /500 MB free/.test(err.message));
  assert.equal(exists(scratch, 'r-a'), false, 'the other reel was tried first');
  assert.equal(exists(scratch, 'r-cur'), true, 'the current reel is never removed');
});

// ---- fix round: items 4, 6 and 7 ----

test('the snapshot size is part of the budget (estimateNeedMB and checkDiskBudget take snapshotMB)', win, () => {
  const plain = estimateNeedMB(BIJLI);
  const withSnap = estimateNeedMB({ ...BIJLI, snapshotMB: 23 });
  assert.equal(withSnap.scratchMB, Math.ceil(11 * 9.7 + 126 + 50 + 23));
  assert.equal(withSnap.mediaMB, plain.mediaMB);
  assert.equal(withSnap.totalMB, Math.ceil(11 * 9.7 + 2 * 126 + 50 + 23));
  assert.equal(estimateNeedMB({ ...BIJLI, snapshotMB: 0 }).scratchMB, plain.scratchMB, 'no snapshot size = as before');
  for (const bad of [-1, Number.NaN, Infinity, '23']) assert.throws(() => estimateNeedMB({ ...BIJLI, snapshotMB: bad }), (err) => err.code === 'validation_failed', String(bad));
  assert.equal(checkDiskBudget({ ...BIJLI, ...onC, snapshotMB: 23, freeMB: free({ 'C:': 1032 }) }).ok, true);
  const low = checkDiskBudget({ ...BIJLI, ...onC, snapshotMB: 23, freeMB: free({ 'C:': 1031 }) });
  assert.equal(low.ok, false);
  assert.equal(low.message, 'Not enough free space on C: (1031 MB free, needs 1032 MB). Plug in D: or free space.');
});

test('the system drive is always read on its own, and the lowest reading of the folders on one drive letter counts (a folder mounted from another volume)', win, () => {
  const asked = [];
  const reading = (dir) => { asked.push(dir); return dir.includes('mnt') ? 700 : 5000; };
  const where = { scratchDir: 'C:\\mnt\\scratch-volume\\reel-engine', mediaDir: 'C:\\app\\data\\media', systemDir: 'C:\\' };
  const r = checkDiskBudget({ ...BIJLI, ...where, freeMB: reading });
  assert.deepEqual([...asked].sort(), [where.mediaDir, where.scratchDir, where.systemDir].sort(), 'every folder is read, the system drive too');
  assert.equal(r.ok, false);
  assert.equal(r.drives.length, 1);
  assert.equal(r.drives[0].freeMB, 700, 'the mounted volume is nearly full, and that reading is the one that counts');
  asked.length = 0;
  checkDiskBudget({ ...BIJLI, ...onC, freeMB: (dir) => { asked.push(dir); return 99_999; } });
  assert.ok(asked.includes('C:\\'), 'the system drive is read even when the scratch and media folders are on the same drive');
});

const MINUTE = 1 / 1440; // in days, for reelFolder's daysOld

test('a cache folder used in the last 30 minutes is kept (an outside render may be using it) unless the caller holds the render lock', (t) => {
  const scratch = tmpDir(t);
  reelFolder(scratch, 'recent', { daysOld: 5 * MINUTE });
  reelFolder(scratch, 'borderline', { daysOld: 29 * MINUTE });
  reelFolder(scratch, 'older', { daysOld: 31 * MINUTE });
  const r = pruneOtherReels({ scratchDir: scratch, keepReelId: 'zzz', cacheMaxMB: 0 });
  assert.deepEqual(r.removed, ['older']);
  assert.deepEqual(['recent', 'borderline'].map((n) => exists(scratch, n)), [true, true]);
  const held = pruneOtherReels({ scratchDir: scratch, keepReelId: 'zzz', cacheMaxMB: 0, lockHeld: true });
  assert.deepEqual(held.removed, ['borderline', 'recent'], 'with the lock held nobody else is using them');
});

test('ensureDiskBudget also keeps recent folders unless the lock is held', win, (t) => {
  const scratch = tmpDir(t);
  reelFolder(scratch, 'r-recent', { daysOld: 2 * MINUTE });
  const reading = () => 700 + 400 * (1 - fs.readdirSync(scratch).length);
  const input = { ...BIJLI, scratchDir: scratch, mediaDir: scratch, systemDir: scratch, keepReelId: 'zzz', freeMB: reading };
  assert.throws(() => ensureDiskBudget(input), (err) => err.code === 'engine_low_disk');
  assert.equal(exists(scratch, 'r-recent'), true);
  const r = ensureDiskBudget({ ...input, lockHeld: true });
  assert.deepEqual(r.pruned, ['r-recent']);
});

test('a folder that cannot be removed (a virus scanner holds a file) is skipped, reported in failed, and the next one is tried', (t) => {
  const scratch = tmpDir(t);
  reelFolder(scratch, 'r-stuck', { daysOld: 30 });
  reelFolder(scratch, 'r-fine', { daysOld: 20 });
  const _rm = (dir, options) => {
    if (path.basename(dir) === 'r-stuck') throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' });
    fs.rmSync(dir, options);
  };
  const r = pruneOtherReels({ scratchDir: scratch, keepReelId: 'zzz', cacheMaxMB: 0, _rm });
  assert.deepEqual(r.removed, ['r-fine']);
  assert.deepEqual(r.failed, ['r-stuck']);
  assert.equal(exists(scratch, 'r-stuck'), true);
});

test('ensureDiskBudget moves on past a folder that cannot be removed', win, (t) => {
  const scratch = tmpDir(t);
  reelFolder(scratch, 'r-stuck', { daysOld: 30 });
  reelFolder(scratch, 'r-fine', { daysOld: 20 });
  const reading = () => 700 + 400 * (2 - fs.readdirSync(scratch).length);
  const _rm = (dir, options) => {
    if (path.basename(dir) === 'r-stuck') throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' });
    fs.rmSync(dir, options);
  };
  const r = ensureDiskBudget({ ...BIJLI, scratchDir: scratch, mediaDir: scratch, systemDir: scratch, keepReelId: 'zzz', freeMB: reading, _rm });
  assert.deepEqual(r.pruned, ['r-fine']);
  assert.equal(r.report.ok, true);
});

test('review fix (LOW 9): a reel folder that holds only range previews (runs/) counts toward the cache limit and can be pruned like any other', (t) => {
  const scratch = fs.mkdtempSync(path.join(process.env.ASM_TEST_RUN_DIR || os.tmpdir(), 'eng-disk-runs-'));
  t.after(() => fs.rmSync(scratch, { recursive: true, force: true }));
  const runs = path.join(scratch, 'reel-old', 'runs', 'range-0-30');
  fs.mkdirSync(runs, { recursive: true });
  fs.writeFileSync(path.join(runs, 'preview.mp4'), Buffer.alloc(3 * 1024 * 1024));
  fs.mkdirSync(path.join(scratch, 'reel-cur', 'win'), { recursive: true });
  const r = pruneOtherReels({ scratchDir: scratch, keepReelId: 'reel-cur', cacheMaxMB: 1, now: Date.now() + 3_600_000 }); // not used in the last 30 min
  assert.deepEqual(r.removed, ['reel-old']);
  assert.equal(fs.existsSync(path.join(scratch, 'reel-old')), false);
});
