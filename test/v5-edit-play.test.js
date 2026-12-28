// Play on Edit plays the video as it will be (public/v5/features/edit/play.model.js): its parts in the video's own order, over what is cut and over pauses made short,
// each part at its own rate. Pure: for the second the player stands at, the part that plays and the second to go to.
import test from 'node:test';
import assert from 'node:assert/strict';
import { playFrom, playStep, touches } from '../public/v5/features/edit/play.model.js';

const part = (from, to, rate = 1, more = {}) => Object.freeze({ from, to, rate, ...more });
const [A, B, C] = [part(2, 5), part(6, 8, 1.25), part(10, 12)];
const PARTS = [A, B, C];

test('inside a part it goes on; just before its end it goes to the next one, over what is cut', () => {
  assert.deepEqual(playStep(PARTS, 3), { part: A, seek: null });
  assert.deepEqual(playStep(PARTS, 4.97), { part: A, seek: null });
  assert.deepEqual(playStep(PARTS, 4.985), { part: B, seek: 6 }, 'a jump takes a moment: it is asked for a little ahead, in the quiet after the last word');
  assert.deepEqual(playStep(PARTS, 5.4), { part: B, seek: 6 }, 'a press into what is cut');
  assert.deepEqual(playStep(PARTS, 5.99), { part: B, seek: null }, 'a video lands a hair before the second it was sent to');
});

test('the last part plays to its end, then it is over', () => {
  assert.deepEqual(playStep(PARTS, 11.99), { part: C, seek: null });
  assert.deepEqual(playStep(PARTS, 12), { part: null, seek: null });
  assert.deepEqual(playStep(PARTS, 30), { part: null, seek: null });
  assert.deepEqual(playStep([], 1), { part: null, seek: null }, 'nothing is in the video');
});

test('a point he moved: the parts follow each other as in the video, not as he said them', () => {
  const moved = [B, A, C]; // B was said after A and comes first
  assert.deepEqual(playStep(moved, 7.99, B), { part: A, seek: 2 });
  assert.deepEqual(playStep(moved, 4.99, A), { part: C, seek: 10 });
  assert.deepEqual(playStep(moved, 1), { part: B, seek: 6 }, 'before all of it: the start of the video');
  assert.deepEqual(playStep(moved, 5.5), { part: C, seek: 10 }, 'in the cut after A the video goes on with what follows A');
});

test('a frame that comes late does not make it play what follows in the recording', () => {
  const [one, two, three] = [part(0, 2), part(5, 6), part(2, 4)]; // said one, three, two
  assert.deepEqual(playStep([one, two, three], 2.3, one), { part: two, seek: 5 }, '0.3 s late, inside the third part already');
  assert.deepEqual(playStep([one, two, three], 2.3), { part: three, seek: null }, 'but when he pressed there, it plays there');
  assert.deepEqual(playStep([one, two, three], 3.5, one), { part: three, seek: null }, 'far from its end he moved the player himself');
});

test('parts that touch are played through: only the rate changes', () => {
  const [slow, fast, on] = [part(0, 3), part(3, 5, 1.2), part(5, 9)];
  assert.ok(touches(slow, fast) && !touches(A, B));
  assert.deepEqual(playStep([slow, fast, on], 2.99, slow), { part: slow, seek: null }, 'to its very end');
  assert.deepEqual(playStep([slow, fast, on], 3.01, slow), { part: fast, seek: null });
  assert.deepEqual(playStep([slow, fast, on], 5.2, slow), { part: on, seek: null }, 'a short one is not gone back to');
  assert.equal(touches(part(0, 3, 1, { tail: 0.1 }), part(3, 5)), false, 'on the screen of several takes they only seem to touch');
});

test('what the video plays beyond the edges of the screen (several takes) is played too', () => {
  const [first, last] = [part(0, 3, 1, { tail: 0.12 }), part(3, 6, 1, { lead: 0.05 })];
  assert.deepEqual(playStep([first, last], 3.05, first), { part: first, seek: null });
  const next = playStep([first, last], 3.11, first);
  assert.equal(next.part, last);
  assert.ok(Math.abs(next.seek - 2.95) < 1e-9);
});

test('when the file is over the part is over too, wherever its end was thought to be', () => {
  assert.deepEqual(playStep([C, A], 11.9, C, true), { part: A, seek: 2 });
  assert.deepEqual(playStep(PARTS, 11.9, C, true), { part: null, seek: null });
});

test('where Play starts: where he stands, after a cut, and from the top at the end', () => {
  assert.deepEqual(playFrom(PARTS, 3), { part: A, seek: null });
  assert.deepEqual(playFrom(PARTS, 0), { part: A, seek: 2 });
  assert.deepEqual(playFrom(PARTS, 5.5), { part: B, seek: 6 });
  assert.deepEqual(playFrom(PARTS, 11.95), { part: A, seek: 2 }, 'the file can end a frame before the part does');
  assert.deepEqual(playFrom(PARTS, 12.4), { part: A, seek: 2 });
  assert.equal(playFrom([], 2), null);
});
