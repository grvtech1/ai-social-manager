// The length of a script line from the script's pace, and whether a 3D shot refuses it (shared by the remake rule and the Make screen).
import test from 'node:test';
import assert from 'node:assert/strict';
import { secondsOf, tooLongFor3d } from '../src/looks/line-seconds.js';
import { SHOT_SECONDS } from '../src/reels/spec-from-line.js';
import { STRINGS } from '../public/v5/strings/en.js';

const view = (ats, seconds) => ({ lines: ats.map((at) => ({ at })), seconds });

test('secondsOf: the next line\'s start minus this one\'s; the last line ends at the video length', () => {
  const v = view([0, 4, 10], 12.5);
  assert.deepEqual([0, 1, 2].map((i) => secondsOf(v, i)), [4, 6, 2.5]);
});

test('secondsOf: rounds to two decimals', () => {
  assert.equal(secondsOf(view([0, 3.14159], 9), 0), 3.14);
  assert.equal(secondsOf(view([1.005, 2.5], 9), 0), 1.5);
});

test('secondsOf: null when the start is missing or the end is not after it', () => {
  assert.equal(secondsOf(view([undefined, 4], 9), 0), null);
  assert.equal(secondsOf(view([null, 4], 9), 0), null);
  assert.equal(secondsOf(view([5, 5], 9), 0), null, 'end equals start');
  assert.equal(secondsOf(view([5, 3], 9), 0), null, 'end before start');
  assert.equal(secondsOf(view([0, 4], null), 1), null, 'the last line of a video with no length');
  assert.equal(secondsOf(view([8], 8), 0), null);
});

test('tooLongFor3d: only a finite number over 15 seconds', () => {
  assert.equal(tooLongFor3d(15), false);
  assert.equal(tooLongFor3d(15.01), true);
  assert.equal(tooLongFor3d(1), false);
  assert.equal(tooLongFor3d(null), false);
  assert.equal(tooLongFor3d(undefined), false);
  assert.equal(tooLongFor3d(Infinity), false);
  assert.equal(tooLongFor3d(NaN), false);
});

test('the Make screen text names the same limit the server refuses on', () => {
  assert.ok(STRINGS.make.long3d.includes(String(SHOT_SECONDS.max)), STRINGS.make.long3d);
});
