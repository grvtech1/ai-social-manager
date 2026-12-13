// Parts of his takes at their own speed, on whole frames (src/edit/speed-ranges.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { AppError } from '../src/core/errors.js';
import { checkedRangeSpeed, rangeFramesOf, splitBySpeed, fittingSpeedRanges } from '../src/edit/speed-ranges.js';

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

test('checkedRangeSpeed: a speed outside the set is refused with the plain message', () => {
  assert.equal(checkedRangeSpeed(1.25), 1.25);
  assert.equal(checkedRangeSpeed(1), 1);
  for (const bad of [1.26, 0.99, NaN, 'fast', undefined]) assert.throws(() => checkedRangeSpeed(bad), /speed must be 1x, 1.15x, 1.2x or 1.25x/);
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

test('fittingSpeedRanges: keeps a range whose words are still its words, drops the rest, keeps a take with no saved words', () => {
  const words = [{ text: 'a', start: 0, end: 0.5 }, { text: 'b', start: 0.6, end: 1 }, { text: 'c', start: 1.1, end: 1.5 }];
  const ok = { takeId: 't', firstWord: 0, lastWord: 1, from: 0, to: 1, speed: 1.2 };
  const moved = { takeId: 't', firstWord: 1, lastWord: 2, from: 0.6, to: 1.9, speed: 1.2 };
  const noWords = { takeId: 'u', firstWord: 0, lastWord: 1, from: 0, to: 1, speed: 1.15 };
  assert.deepEqual(fittingSpeedRanges([ok, moved, noWords], { t: words }), [ok, noWords]);
  assert.equal(fittingSpeedRanges(null, { t: words }), null);
});

test('checkedRangeSpeed: only 1, 1.15, 1.2 and 1.25, and a refusal is an AppError', () => {
  for (const speed of [1, 1.15, 1.2, 1.25]) assert.equal(checkedRangeSpeed(speed), speed);
  for (const speed of [1.05, 1.1, 1.17, 1.24, 1.26, 1.3, 0.9, 0, -1, NaN, undefined, null, '1.2x', Infinity]) {
    assert.throws(() => checkedRangeSpeed(speed), (err) => err instanceof AppError && err.code === 'validation_failed' && /1\.15x, 1\.2x or 1\.25x/.test(err.message), `${speed}`);
  }
});
