// Block: the join. The slide starts on the old picture, is half way in the middle and ends on the new one.
import test from 'node:test';
import assert from 'node:assert/strict';
import { slideAt } from '../src/footage-fx/blocks/join.js';

const join = { at: 0.5, frames: 10, k: 3.2 };

test('join: at rest at both ends, half way between the last old frame and the first new one', () => {
  for (const t of [-1, 0, 0.5]) assert.equal(slideAt(join, t), 0);
  for (const t of [10.5, 11, 12]) assert.equal(slideAt(join, t), 1);
  assert.ok(Math.abs(slideAt(join, 5.5) - 0.5) < 1e-9, 'a part of 12 frames: the change is between frame 5 and 6');
});

test('join: it only goes forward, and is faster in the middle than at the ends', () => {
  const at = Array.from({ length: 12 }, (_, t) => slideAt(join, t));
  assert.ok(at.every((v, i) => i === 0 || v >= at[i - 1]));
  assert.ok(at[6] - at[5] > 5 * (at[2] - at[1]));
});
