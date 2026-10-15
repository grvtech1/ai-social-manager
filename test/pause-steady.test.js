// Pauses in a noisy room (15 Oct): single 50 ms noise windows inside a pause broke it into crumbs
// shorter than a pause, so no jump cut was made at all. The loudness is read through a short moving
// median first: a lone spike (or a lone dip inside a word) no longer counts.
import test from 'node:test';
import assert from 'node:assert/strict';
import { quietRuns, steadyLevels } from '../src/media/silence.js';

test('steadyLevels: a lone loud or quiet window is smoothed away; the given levels are not changed', () => {
  const levels = [-50, -50, -30, -50, -50];
  assert.deepEqual(steadyLevels(levels), [-50, -50, -50, -50, -50]);
  assert.deepEqual(levels, [-50, -50, -30, -50, -50], 'not changed in place');
  assert.deepEqual(steadyLevels([-30, -30, -50, -30, -30]), [-30, -30, -30, -30, -30]);
  // Two loud windows in a row are speech, not a spike: kept.
  assert.deepEqual(steadyLevels([-50, -30, -30, -50, -50]), [-50, -30, -30, -50, -50]);
  assert.deepEqual(steadyLevels([]), []);
});

test('a pause crumbled by noise spikes is found whole once the levels are steadied', () => {
  const speech = Array(10).fill(-25);
  // One second of room noise at -50 dB with a spike every third window.
  const pause = Array.from({ length: 20 }, (_, i) => (i % 3 === 2 ? -32 : -50));
  const levels = [...speech, ...pause, ...speech];
  const total = levels.length * 0.05;
  assert.deepEqual(quietRuns(levels, -40, total, 0.2), [], 'raw: only 0.1 s crumbs, no pause');
  const runs = quietRuns(steadyLevels(levels), -40, total, 0.2);
  assert.equal(runs.length, 1);
  assert.ok(Math.abs(runs[0][0] - 0.5) < 0.06 && Math.abs(runs[0][1] - 1.5) < 0.06, JSON.stringify(runs));
});
