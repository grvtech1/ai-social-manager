// Parts of his takes at their own speed, on whole frames (src/edit/speed-ranges.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { checkedRangeSpeed, rangeFramesOf, splitBySpeed } from '../src/edit/speed-ranges.js';

const TAKES = { a: { offset: 0.1 }, b: {} };

test('rangeFramesOf: whole words on whole frames of the file clock, overlaps trimmed, 1x and unknown takes left out', () => {
  const got = rangeFramesOf([
    { takeId: 'a', from: 1.0, to: 2.0, speed: 1.2 },
    { takeId: 'a', from: 0.5, to: 1.05, speed: 1.15 },
    { takeId: 'a', from: 3, to: 4, speed: 1 },
    { takeId: 'b', from: 0.01, to: 0.02, speed: 1.25 },
    { takeId: 'z', from: 1, to: 2, speed: 1.2 },
  ], TAKES);
  assert.deepEqual(got, {
    a: [{ f0: 18, f1: 35, speed: 1.15 }, { f0: 35, f1: 63, speed: 1.2 }],
    b: [{ f0: 0, f1: 1, speed: 1.25 }],
  });
  assert.deepEqual(rangeFramesOf(null, TAKES), {});
  assert.deepEqual(rangeFramesOf([{ takeId: 'a', from: 2, to: 2, speed: 1.2 }], TAKES), {}, 'no length');
});

test('checkedRangeSpeed: 1 to 1.25 only', () => {
  assert.equal(checkedRangeSpeed(1.25), 1.25);
  assert.equal(checkedRangeSpeed(1), 1);
  for (const bad of [1.26, 0.99, NaN, 'fast', undefined]) assert.throws(() => checkedRangeSpeed(bad), /speed must be from 1x to 1.25x/);
});

const SEG = Object.freeze({ takeId: 'a', in: 1, out: 3, f0: 30, f1: 90, lineId: 'l1' });

test('splitBySpeed: no range inside it gives the part itself', () => {
  assert.equal(splitBySpeed(SEG, [])[0], SEG);
  assert.equal(splitBySpeed(SEG, [{ f0: 0, f1: 30, speed: 1.2 }])[0], SEG, 'a range that only touches its start');
});

test('splitBySpeed: a range inside it makes three pieces, the later two speed seams', () => {
  const got = splitBySpeed(SEG, [{ f0: 45, f1: 60, speed: 1.2 }]);
  assert.deepEqual(got, [
    { ...SEG, f0: 30, f1: 45, in: 1, out: 1.5 },
    { ...SEG, f0: 45, f1: 60, in: 1.5, out: 2, speed: 1.2, speedSeam: true },
    { ...SEG, f0: 60, f1: 90, in: 2, out: 3, speedSeam: true },
  ]);
});

test('splitBySpeed: a range over the whole part gives it the speed; touching ranges of one speed join', () => {
  assert.deepEqual(splitBySpeed(SEG, [{ f0: 0, f1: 200, speed: 1.25 }]), [{ ...SEG, speed: 1.25 }]);
  const joined = splitBySpeed(SEG, [{ f0: 20, f1: 50, speed: 1.2 }, { f0: 50, f1: 70, speed: 1.2 }]);
  assert.deepEqual(joined.map((p) => [p.f0, p.f1, p.speed ?? 1]), [[30, 70, 1.2], [70, 90, 1]]);
});
