// A clip joined from his takes: the punch-in changes exactly where it cuts from one take (or part)
// to the next, moved through the jump cuts; and what the join evened out is said in words.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { withJoinCuts } from '../src/media/render.js';
import { JUMP_ZOOM, punchBoundaries, punchRanges } from '../src/media/split.js';
import { FPS, punchZooms } from '../public/v5/features/edit/fx.plan.model.js';
import { matchedTakes } from '../src/content/takes-job.js';

const SEGMENTS = [{ in: 0.4, out: 3.4 }, { in: 10, out: 13.5 }, { in: 2, out: 5 }];

test('withJoinCuts: the joins of a clip made from takes join the jump-cut times, moved through the jump cuts', () => {
  assert.deepEqual(withJoinCuts([], SEGMENTS), [3, 6.5]);
  assert.deepEqual(withJoinCuts([1.2, 5], SEGMENTS), [1.2, 3, 5, 6.5], 'merged and sorted');
  assert.deepEqual(withJoinCuts([3], SEGMENTS), [3, 6.5], 'once each');
  // Jump cuts removed 1 s at 1–2 s: a join at 3 s of the joined clip lands at 2 s of the tightened one.
  assert.deepEqual(withJoinCuts([1], SEGMENTS, [[0, 1], [2, 10]]), [1, 2, 5.5]);
  assert.deepEqual(withJoinCuts([1, 2], undefined), [1, 2], 'an ordinary recording: unchanged');
  assert.deepEqual(withJoinCuts([], [{ in: 0, out: 2 }]), [], 'one part: no join');
});

test('the punch-in then changes on the join, not at the line\'s start a moment later', () => {
  const sceneStarts = [0, 3.12, 6.6];
  const cuts = withJoinCuts([], SEGMENTS);
  const at = punchBoundaries(sceneStarts, cuts);
  assert.ok(at.includes(3) && !at.includes(3.12), `zoom changes on the cut at 3 s (${at})`);
  assert.ok(at.includes(6.5) && !at.includes(6.6));
});

test('matchedTakes: what the join evened out, per take, in words; takes left alone are not listed', () => {
  const takes = { t1: { path: 'C:/u/a.mp4', original_name: 'take-A.mp4' }, t2: { path: 'C:/u/b.mp4', original_name: 'take-B.mp4' }, t3: { path: 'C:/u/c.mp4', original_name: 'take-C.mp4' } };
  const out = matchedTakes({
    'C:/u/a.mp4': { gain: 1, du: 0, dv: 0, db: 0 },
    'C:/u/b.mp4': { gain: 0.93, du: -2, dv: 3, db: 5 },
    'C:/u/c.mp4': { gain: 1, du: 0, dv: 0, db: -1.5 },
  }, takes);
  assert.deepEqual(out.map((m) => m.what), ['take-B.mp4 brightness -7%, colour warmer, sound +5 dB', 'take-C.mp4 sound -1.5 dB']);
  assert.deepEqual([out[0].brightness, out[0].colour, out[0].soundDb], ['-7%', 'warmer', 5]);
  assert.deepEqual(matchedTakes(undefined, takes), []);
});

// Where three made videos cut from one part of a take to the next (seconds in the video, times only).
const CUT_LISTS = [
  [0.6, 2.467, 6.8, 8.233, 10.4, 11.367, 19.5, 23.067],
  [3.1, 6.133, 7.633, 20.233, 21.4, 24.867, 26.333, 30.867, 31.767, 34.667, 40, 43.233, 43.967, 45.1, 48.5, 49.8, 51.567, 53, 56.767, 59.5,
    64.2, 67.267, 69.3, 71.233, 73.6, 76.033, 76.7, 81.667, 85, 86.433, 87.9, 90.667, 91.633, 96.7, 100.9, 101.867, 106.067, 107.2, 108.5, 109.733, 117.767],
  [3.1, 4.333, 16.933, 18.1, 21.5, 23.1, 24, 29.1, 32.667, 33.967, 35.733, 37.167, 40.833, 42.767, 45.133, 47.567, 48.233, 50.633, 53.3, 54.267,
    59.333, 63.533, 64.5, 68.6],
];

test('every jump gets its change of framing: only a jump right after another change stays plain', () => {
  const plain = CUT_LISTS.map((cuts) => {
    const at = punchBoundaries([0], cuts);
    assert.ok(at.every((t, i) => !i || t - at[i - 1] >= 0.8 - 1e-9), 'never two changes closer than 0.8 s');
    return cuts.filter((t) => !at.includes(t)).length;
  });
  assert.deepEqual(plain, [1, 2, 1], '4 of 73 cuts (18 before)');
});

test('a cut always wins over a new point; a new point without a cut still waits 1.4 s from every change', () => {
  assert.deepEqual(punchBoundaries([0, 5], [5.5]), [0, 5.5], 'the point just before the cut gives way');
  assert.deepEqual(punchBoundaries([0, 4.2], [3]), [0, 3], 'and the one just after it');
  assert.deepEqual(punchBoundaries([0, 1], []), [0]);
  assert.deepEqual(punchBoundaries([0, 1.4, 2.9], []), [0, 1.4, 2.9]);
  assert.deepEqual(punchBoundaries([0], [0.5, 1, 1.9]), [0, 1, 1.9], 'two cuts keep 0.8 s between them');
  assert.deepEqual(punchBoundaries([0, 3.12, 6.6], [3, 6.5]), [0, 3, 6.5]);
  assert.deepEqual(punchBoundaries([], []), []);
});

test('the Edit screen zooms the same shots as the video', () => {
  const lists = [...CUT_LISTS.map((cuts) => [[0, 12.01, 33.5, 70.2], cuts]), [[0, 5], [5.5]], [[0, 3.12, 6.6], [3, 6.5]], [[0], [0.5, 1, 1.9]], [[], []]];
  for (const [starts, cuts] of lists) {
    const video = punchRanges(punchBoundaries(starts, cuts), 130).map(([a, b]) => {
      const startFrame = Math.ceil(Number(a.toFixed(3)) * FPS - 1e-9);
      return { startFrame, frames: Math.floor(Number(b.toFixed(3)) * FPS + 1e-9) + 1 - startFrame, scale: 1 + JUMP_ZOOM };
    });
    assert.deepEqual(punchZooms(starts, cuts, 130), video);
  }
});
