// Slice 1A B2: at export the render's timing receipt is verified again (the same rule as at filing and at a Stage import). The
// script's scene times come from an explicit mapping only (the scene id stored with each row; legacy rows without ids by position
// only when the counts agree), and from no timeline whose receipt does not verify. Pure.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { scriptTimes } from '../src/publishing/export.js';
import { timingSha256 } from '../src/content/timing-receipt.js';

const SHA = 'a'.repeat(64);
const pkg = { scenes: [{ id: 'hook' }, { id: 's1' }, { id: 'cta' }] };
const engineTimeline = { fps: 30, durationS: 3, scenes: [{ segmentId: 'one', start: 0, end: 1 }, { segmentId: 'two', start: 1, end: 2 }, { segmentId: 'three', start: 2, end: 3 }], captions: [] };
const native = () => ({
  scenes: [{ sceneId: 'hook', segmentId: 'one', start: 0, end: 1 }, { sceneId: 's1', segmentId: 'two', start: 1, end: 2 }, { sceneId: 'cta', segmentId: 'three', start: 2, end: 3 }],
  engineTimeline,
  timingReceipt: { receiptVersion: 1, videoSha256: SHA, timelineSha256: timingSha256(engineTimeline, ['one', 'two', 'three']), renderId: 'rnd_1', fps: 30, range: null, sceneIds: ['one', 'two', 'three'] },
});
const span = (start, end) => ({ start, end });

test('a native 3D render whose receipt verifies exports its mapped scene times', () => {
  assert.deepEqual(scriptTimes(pkg, native(), SHA), { times: [span(0, 1), span(1, 2), span(2, 3)], receipt: 'verified' });
});

test('a receipt that does not verify (another MP4, a swapped timeline) exports no scene times and says so', () => {
  assert.deepEqual(scriptTimes(pkg, native(), 'b'.repeat(64)), { times: [null, null, null], receipt: 'failed' });
  const swapped = { ...native(), engineTimeline: { ...engineTimeline, scenes: [span(0, 1.5), span(1.5, 2), span(2, 3)].map((s, i) => ({ ...s, segmentId: ['one', 'two', 'three'][i] })) } };
  assert.equal(scriptTimes(pkg, swapped, SHA).receipt, 'failed');
});

test('times follow the stored scene ids, not the row order; an id the package does not have gives no time', () => {
  const t = { scenes: [{ sceneId: 's1', start: 1, end: 2 }, { sceneId: 'hook', start: 0, end: 1 }, { sceneId: 'gone', start: 2, end: 3 }] };
  assert.deepEqual(scriptTimes(pkg, t, SHA), { times: [span(0, 1), span(1, 2), null], receipt: 'none' });
});

test('legacy: rows without ids keep their position when the counts agree (as before), else no times; no timings, no times', () => {
  assert.deepEqual(scriptTimes(pkg, { scenes: [span(0, 1), span(1, 2), span(2, 3)] }, SHA).times, [span(0, 1), span(1, 2), span(2, 3)]);
  assert.deepEqual(scriptTimes(pkg, { scenes: [span(0, 1), span(1, 3)] }, SHA).times, [null, null, null]);
  assert.deepEqual(scriptTimes(pkg, null, SHA), { times: [null, null, null], receipt: 'none' });
});
