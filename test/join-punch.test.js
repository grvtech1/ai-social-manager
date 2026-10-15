// A clip joined from his takes: the punch-in changes exactly where it cuts from one take (or part)
// to the next, moved through the jump cuts; and what the join evened out is said in words.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { withJoinCuts } from '../src/media/render.js';
import { punchBoundaries } from '../src/media/split.js';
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
