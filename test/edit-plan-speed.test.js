// Phase 1a: a chosen part (range) of his take at its own speed, in the plan the join and the browser both read.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { FPS } from '../src/edit/cut.js';
import { partFrames } from '../src/edit/plan.js';
import { RANGE_SPEEDS } from '../src/edit/speed-ranges.js';
import { edit104, input104 } from './edit-104-fixture.js';

const GOLDEN = JSON.parse(fs.readFileSync(new URL('./fixtures/edit-104-golden.json', import.meta.url), 'utf8'));
/** The plan without `places` (each word by its number in the take, for the Edit screen): the kept plans are from before there was one. */
const planOnly = ({ places: _places, ...plan }) => plan;
const FRAME = 1 / FPS;
const totalFrames = (edit) => edit.segments.reduce((t, s) => t + s.frames, 0);

/** A speed range over the n-th kept line of review 104 (its words' indices and transcript-clock times). */
function rangeOverLine(n, speed) {
  const { story, words } = input104();
  const line = story.lines.filter((l) => l.status === 'kept')[n];
  const all = words[line.take];
  const idx = all.flatMap((w, i) => (w.start >= line.start - 0.001 && w.end <= line.end + 0.001 ? [i] : []));
  const firstWord = idx[0];
  const lastWord = idx.at(-1);
  return { line, range: { takeId: line.take, firstWord, lastWord, from: all[firstWord].start, to: all[lastWord].end, speed } };
}

test('golden: without speed ranges the plan is exactly what it was (1x and 1.05x, no list or an empty list)', () => {
  assert.deepEqual(planOnly(edit104()), GOLDEN.normal);
  assert.deepEqual(planOnly(edit104({ speed: 1.05 })), GOLDEN.fast);
  assert.deepEqual(planOnly(edit104({ speedRanges: [] })), GOLDEN.normal);
  assert.deepEqual(planOnly(edit104({ speed: 1.05, speedRanges: [] })), GOLDEN.fast);
});

test('the allowed range speeds are exactly 1.15, 1.2 and 1.25', () => {
  assert.deepEqual([...RANGE_SPEEDS], [1.15, 1.2, 1.25]);
  assert.ok(Object.isFrozen(RANGE_SPEEDS));
});

test('a line at 1.2x: its parts carry the speed and their frames, the rest of the plan keeps its frames', () => {
  const base = edit104();
  const { line, range } = rangeOverLine(3, 1.2);
  const fast = edit104({ speedRanges: [range] });
  const sped = fast.segments.filter((s) => s.speed === 1.2);
  assert.ok(sped.length >= 1, 'some part is sped up');
  for (const s of sped) {
    assert.equal(s.frames, partFrames(s.f0, s.f1, 1.2));
    assert.equal(s.takeId, line.take);
  }
  for (const s of fast.segments.filter((x) => !x.speed)) assert.equal(s.frames, s.f1 - s.f0, 'outside the range: as recorded');
  // The same source frames, only cut at the range's edges (on whole frames).
  const frameSet = (edit) => edit.segments.flatMap((s) => Array.from({ length: s.f1 - s.f0 }, (_, k) => `${s.takeId}:${s.f0 + k}`));
  assert.deepEqual(frameSet(fast), frameSet(base));
  for (const s of fast.segments) assert.equal(s.in, s.f0 / FPS);
  const saved = sped.reduce((t, s) => t + (s.f1 - s.f0) - s.frames, 0);
  assert.ok(saved > 0);
  assert.equal(totalFrames(fast), totalFrames(base) - saved);
  assert.equal(fast.seconds, Math.round((totalFrames(fast) / FPS) * 1000) / 1000);
});

test('a line at 1.2x: a speed edge is not a picture cut, and later words land earlier by exactly the frames saved', () => {
  const base = edit104();
  const { line, range } = rangeOverLine(3, 1.2);
  const fast = edit104({ speedRanges: [range] });
  assert.deepEqual(fast.cuts.length, base.cuts.length, 'the picture cuts where it cut before, never at a speed edge');
  assert.ok(fast.segments.some((s) => s.speedSeam), 'the part after a speed edge is marked as a seam');
  const saved = (totalFrames(base) - totalFrames(fast)) / FPS;
  const lineIdx = base.lines.findIndex((l) => l.id === line.id);
  const later = base.lines[lineIdx + 2];
  const laterFast = fast.lines.find((l) => l.id === later.id);
  assert.ok(Math.abs(laterFast.start - (later.start - saved)) <= FRAME / 2, `${laterFast.start} vs ${later.start - saved}`);
  const before = base.lines[lineIdx - 1];
  assert.deepEqual(fast.lines.find((l) => l.id === before.id), before, 'a line before the range does not move');
  const own = fast.lines.find((l) => l.id === line.id);
  const ownBase = base.lines[lineIdx];
  const ratio = (ownBase.end - ownBase.start) / (own.end - own.start);
  assert.ok(Math.abs(ratio - 1.2) < 0.03, `the line plays ${ratio.toFixed(3)}x as fast`);
  fast.words.forEach((w, i) => { if (i) assert.ok(w.start >= fast.words[i - 1].start - 1e-6, `word ${i} out of order`); });
});

test('a range speed replaces the whole-video pace for its part, never multiplies it', () => {
  const { range } = rangeOverLine(3, 1.25);
  const fast = edit104({ speed: 1.05, speedRanges: [range] });
  assert.equal(fast.speed, 1.05);
  for (const s of fast.segments) assert.equal(s.frames, partFrames(s.f0, s.f1, s.speed ?? 1.05));
  assert.ok(fast.segments.some((s) => s.speed === 1.25));
});

test('a range on a take the plan does not use, or one without length, changes nothing', () => {
  const { range } = rangeOverLine(3, 1.2);
  assert.deepEqual(planOnly(edit104({ speedRanges: [{ ...range, takeId: 'no-such-take' }] })), GOLDEN.normal);
});

test('a range speed outside 1 to 1.25 is refused with a plain message', () => {
  const { range } = rangeOverLine(3, 1.2);
  assert.throws(() => edit104({ speedRanges: [{ ...range, speed: 1.5 }] }), /speed/i);
  assert.throws(() => edit104({ speedRanges: [{ ...range, speed: 0.9 }] }), /speed/i);
});
