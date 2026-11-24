// The app's copy of the timing receipt (Slice 1A B2): the canonical timing form must be byte-identical to
// AI-PopUp-work/tools/app/timing-receipt.mjs, reels/_stage core/receipt.js and reels/engine/timing_receipt.py (one
// known-answer vector pins all of them), and verifyReceipt keeps the tools' semantics. verifyRenderReceipt re-checks a
// FILED render's receipt from its stored timings (a Stage import or a native 3D render). Pure: no database, no files.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { timingCanonical, timingSha256, verifyReceipt, receiptTimeline, verifyRenderReceipt } from '../src/content/timing-receipt.js';

// copied verbatim from tools/app/import-timeline.test.mjs (GOLDEN): if this changes, all four implementations change together
const GOLDEN = '{"captions":[{"endUs":500000,"startUs":0,"words":[{"startUs":0,"text":"Ab"}]},'
  + '{"endUs":2000000,"startUs":500000,"words":[{"startUs":500000,"text":"Yeh"},{"startUs":1250000,"text":"देखो"}]}],'
  + '"durationUs":2000000,"fps":30,"scenes":[{"endUs":1200000,"id":"c1","startUs":0},{"endUs":2000000,"id":"c2","startUs":1200000}],"v":1}';
const sha = (s) => createHash('sha256').update(s, 'utf8').digest('hex');
const SHA_A = 'a'.repeat(64);
const SHA_B = 'b'.repeat(64);

function cut(videoSha256, boundary = 1.2, lastWord = 1.25) {
  return {
    schemaVersion: 1, videoSha256, fps: 30, durationS: 2,
    scenes: [{ sceneId: 'hook', start: 0, end: boundary }, { sceneId: 'result', start: boundary, end: 2 }],
    captions: [{ start: 0, end: 0.5, words: [{ text: 'Ab', start: 0 }] }, { start: 0.5, end: 2, words: [{ text: 'Yeh', start: 0.5 }, { text: 'देखो', start: lastWord }] }],
  };
}
const receiptFor = (timeline, overrides = {}) => ({ receiptVersion: 1, videoSha256: timeline.videoSha256, timelineSha256: timingSha256(timeline, ['c1', 'c2']),
  renderId: 'stage-0123456789abcdef01234567', fps: 30, range: null, sceneIds: ['c1', 'c2'], ...overrides });
const withReceipt = (timeline, overrides) => ({ ...timeline, receipt: receiptFor(timeline, overrides) });

test('canonical timing form: the shared known-answer vector holds in the app copy', () => {
  assert.equal(timingCanonical(cut(SHA_A), ['c1', 'c2']), GOLDEN);
  assert.equal(timingSha256(cut(SHA_A), ['c1', 'c2']), sha(GOLDEN));
});

test('the tools copy (AIPOP_TOOLS_DIR = the tools repo folder, optional) gives the same canonical string and the same verdicts', async (t) => {
  // no personal path in the repo (security review L2): the folder comes from the environment; without it only this cross-check skips
  const dir = process.env.AIPOP_TOOLS_DIR;
  if (!dir) return t.skip('set AIPOP_TOOLS_DIR to the tools repo folder to compare with tools/app/timing-receipt.mjs');
  const fs = await import('node:fs');
  const path = await import('node:path');
  const { pathToFileURL } = await import('node:url');
  const file = path.join(dir, 'app', 'timing-receipt.mjs');
  if (!fs.existsSync(file)) return t.skip(`${file} is not there`);
  const tools = await import(pathToFileURL(file).href);
  const odd = { fps: 30, durationS: 2.0333333, scenes: [{ start: 0, end: 0.9666667 }, { start: 0.9666667, end: 2.0333333 }], captions: [{ start: 0.1, end: 0.7, words: [{ start: 0.1000005, text: 'ünï' }] }] };
  assert.equal(timingCanonical(odd, ['x', 'y']), tools.timingCanonical(odd, ['x', 'y']));
  const good = withReceipt(cut(SHA_A));
  assert.deepEqual(verifyReceipt(good, SHA_A), tools.verifyReceipt(good, SHA_A));
  assert.throws(() => tools.verifyReceipt({ ...cut(SHA_B, 1.0, 1.1), receipt: receiptFor(cut(SHA_A)) }, SHA_A), /timeline differs/);
});

test('verifyReceipt: two cuts of the same length each verify with their own receipt; the copy it returns is the tools shape', () => {
  const a = verifyReceipt(withReceipt(cut(SHA_A)), SHA_A);
  const b = verifyReceipt(withReceipt(cut(SHA_B, 1.0, 1.1)), SHA_B);
  assert.notEqual(a.timelineSha256, b.timelineSha256);
  assert.deepEqual(a, { receiptVersion: 1, videoSha256: SHA_A, timelineSha256: timingSha256(cut(SHA_A), ['c1', 'c2']), renderId: 'stage-0123456789abcdef01234567', fps: 30, range: null, sceneIds: ['c1', 'c2'] });
});

test('verifyReceipt: swapped timelines, another MP4, scenes in another order, missing mapping, tombstones and a range all fail', () => {
  const b = withReceipt(cut(SHA_B, 1.0, 1.1));
  assert.throws(() => verifyReceipt({ ...cut(SHA_A), receipt: b.receipt }, SHA_B), /timeline differs/);           // A's timings under B's receipt
  assert.throws(() => verifyReceipt({ ...cut(SHA_B, 1.0, 1.1), receipt: receiptFor(cut(SHA_A)) }, SHA_A), /timeline differs/);
  assert.throws(() => verifyReceipt(withReceipt(cut(SHA_A)), SHA_B), /different MP4/);
  assert.throws(() => verifyReceipt({ ...cut(SHA_A), receipt: { ...receiptFor(cut(SHA_A)), sceneIds: ['c2', 'c1'] } }, SHA_A), /timeline differs/);
  assert.throws(() => verifyReceipt({ ...cut(SHA_A), receipt: { ...receiptFor(cut(SHA_A)), sceneIds: ['c1'] } }, SHA_A), /scene mapping missing/);
  assert.throws(() => verifyReceipt({ ...cut(SHA_A), receipt: { ...receiptFor(cut(SHA_A)), sceneIds: ['c1', 'c1'] } }, SHA_A), /scene mapping missing/);
  assert.throws(() => verifyReceipt({ ...cut(SHA_A), receipt: { gatesFailed: true, receiptVersion: 1 } }, SHA_A), /failed its gates/);
  assert.throws(() => verifyReceipt({ ...cut(SHA_A), receipt: { receiptError: 'x', receiptVersion: 1 } }, SHA_A), /could not write its receipt/);
  assert.throws(() => verifyReceipt(withReceipt(cut(SHA_A), { range: { f0: 0, f1: 3 } }), SHA_A), /range must be null/);
  assert.throws(() => verifyReceipt(withReceipt(cut(SHA_A), { renderId: '' }), SHA_A), /render identity/);
  assert.throws(() => verifyReceipt(withReceipt(cut(SHA_A), { fps: 25 }), SHA_A), /fps differs/);
  assert.throws(() => verifyReceipt(cut(SHA_A), SHA_A), /receiptVersion 1/);
});

// What tools/app/import-finished.mjs stores for a verified Stage import
const stageTimings = (timeline, receipt) => ({
  scenes: timeline.scenes, timingMethod: 'external_edit_timeline',
  importTimeline: { schemaVersion: 1, fps: timeline.fps, durationS: timeline.durationS, captions: timeline.captions }, timingReceipt: receipt,
});

test('verifyRenderReceipt: a filed Stage import re-verifies from its stored timings; another file hash or an edited stored scene fails', () => {
  const t = stageTimings(cut(SHA_A), receiptFor(cut(SHA_A)));
  assert.deepEqual(receiptTimeline(t), { fps: 30, durationS: 2, scenes: cut(SHA_A).scenes, captions: cut(SHA_A).captions });
  assert.equal(verifyRenderReceipt(t, SHA_A).ok, true);
  const other = verifyRenderReceipt(t, SHA_B);
  assert.equal(other.ok, false);
  assert.match(other.why, /different MP4/);
  const edited = { ...t, scenes: [{ ...t.scenes[0], end: 1.1 }, { ...t.scenes[1], start: 1.1 }] };
  assert.equal(verifyRenderReceipt(edited, SHA_A).ok, false);
});

test('verifyRenderReceipt: a render without a receipt is legacy (none), never a failure', () => {
  assert.deepEqual(verifyRenderReceipt({ scenes: [] }, SHA_A), { ok: true, receipt: null });
  assert.deepEqual(verifyRenderReceipt(null, SHA_A), { ok: true, receipt: null });
  assert.equal(receiptTimeline({ scenes: [] }), null);
});

test('verifyRenderReceipt: a native 3D render re-verifies from its engine timeline (segments, not the mapped package scenes)', () => {
  const engineTimeline = { fps: 30, durationS: 3, scenes: [{ segmentId: 'one', start: 0, end: 1.5 }, { segmentId: 'two', start: 1.5, end: 3 }], captions: [] };
  const receipt = { receiptVersion: 1, videoSha256: SHA_A, timelineSha256: timingSha256(engineTimeline, ['one', 'two']), renderId: 'rnd_x', fps: 30, range: null, sceneIds: ['one', 'two'] };
  const t = { scenes: [{ sceneId: 'hook', segmentId: 'one', start: 0, end: 1.5 }, { sceneId: 'result', segmentId: 'two', start: 1.5, end: 3 }], engineTimeline, timingReceipt: receipt };
  assert.equal(verifyRenderReceipt(t, SHA_A).ok, true);
  assert.equal(verifyRenderReceipt({ ...t, engineTimeline: { ...engineTimeline, durationS: 2.9 } }, SHA_A).ok, false);
});
