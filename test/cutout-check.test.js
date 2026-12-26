// The check of a cut-out, on a drawn figure whose true cut-out is known: the true one passes, planted faults are refused.
import test from 'node:test';
import assert from 'node:assert/strict';
import { calm, fastParts, faultsOf, judge, LIMITS, measured, NOT_CLEAN, offWall, OTHER_WALL, trembleOf, UNKNOWN_WALL } from '../src/media/cutout/check.js';
import { layPicture } from '../src/media/cutout/light.js';
import { blur, grown, shrunk } from '../src/media/cutout/pixels.js';
import { draw, SIZE } from './cutout-helpers.js';

const { width, height } = SIZE;
const count = width * height;
const area = measured(SIZE);
const wall = layPicture(new Float32Array(count * 3), draw({ him: false, noise: 0 }).picture, SIZE);
const soften = (alpha, sigma) => Uint8Array.from(blur(alpha, SIZE, sigma), Math.round);
/** The cut-out with its solid part made larger or smaller, its edge soft again. */
const resized = (alpha, change, r) => soften(change(alpha.map((v) => (v > 127 ? 1 : 0)), SIZE, r).map((v) => v * 255), 0.7);
const aside = (alpha, by) => alpha.map((_, i) => (i % width >= by ? alpha[i - by] : 0));
const boxed = (alpha, [left, top, w, h], value) => alpha.map((v, i) => { const [x, y] = [i % width, Math.floor(i / width)]; return x >= left && x < left + w && y >= top && y < top + h ? value : v; });

const drawn = new Map(); // three pictures in a row and what they say by themselves, drawn once for each way of moving
function shotsOf(step) {
  if (!drawn.has(step)) {
    const shots = [0, 1, 2].map((k) => draw({ side: k * step, seed: 10 + k }));
    const greys = shots.map((s) => calm(s.picture, area.size));
    drawn.set(step, shots.map((s, k) => ({ ...s, grey: greys[k], off: offWall(s.picture, wall, SIZE, area.size), fast: fastParts(greys[k], greys.filter((_, j) => Math.abs(j - k) === 1), area.size) })));
  }
  return drawn.get(step);
}

/** The numbers of three pictures in a row, each cut out by `cut(truth, k)`. */
function rowsOf(cut, { step = 0, known = null, behind = null } = {}) {
  const shots = shotsOf(step);
  const alphas = shots.map((s, k) => cut(s.truth, k));
  return shots.map((s, k) => ({
    ...faultsOf({ alpha: alphas[k], off: behind ? offWall(s.picture, behind, SIZE, area.size) : s.off, known, fast: s.fast }, area),
    ...(k === 1 ? trembleOf(alphas, shots.map((x) => x.grey), area) : { flicker: null, pop: 0 }),
  }));
}

test('cut-out check: the true cut-out of a drawn figure passes with room to spare, still and moving', () => {
  for (const step of [0, 1.5]) {
    const verdict = judge(rowsOf((truth) => truth, { step }));
    assert.deepEqual(verdict, { ok: true, over: {}, reason: null });
  }
});

const FAULTS = {
  'moved 3 px to the side': (a) => aside(a, 3),
  'a rim of 4 px of wall': (a) => resized(a, grown, 4),
  'a rim of 3 px of wall': (a) => resized(a, grown, 3),
  'eaten by 2 px': (a) => resized(a, shrunk, 2),
  'a hole in him': (a) => boxed(a, [165, 180, 26, 26], 0),
  'a patch of wall kept beside his head': (a) => boxed(a, [232, 215, 30, 30], 255),
  'a veil of wall over a wide edge': (a) => soften(a, 4),
  'a see-through head': (a) => a.map((v, i) => (i < width * 260 && v > 200 ? 170 : v)),
};
for (const [name, plant] of Object.entries(FAULTS)) {
  test(`cut-out check: refused with ${name}`, () => {
    const verdict = judge(rowsOf(plant));
    assert.equal(verdict.ok, false, JSON.stringify(rowsOf(plant)[1]));
    assert.equal(verdict.reason, NOT_CLEAN);
  });
}

test('cut-out check: refused when the cut-outs come three pictures late, or one part blinks', () => {
  const late = judge(rowsOf((_, k) => draw({ side: (k - 3) * 1.5, noise: 0 }).truth, { step: 1.5 }));
  assert.equal(late.ok, false);
  const blink = rowsOf((truth, k) => (k === 1 ? resized(truth, shrunk, 5) : truth));
  assert.ok(blink[1].pop > LIMITS.pop, `pop ${blink[1].pop}`);
});

test('cut-out check: another room behind him, or a wall that was never seen, has its own sentence', () => {
  const other = layPicture(new Float32Array(count * 3), draw({ him: false, noise: 0, camera: [40, 0] }).picture, SIZE);
  assert.equal(judge(rowsOf((truth) => truth, { behind: other })).reason, OTHER_WALL);
  const known = Uint8Array.from({ length: count }, (_, i) => (i % width < width / 2 ? 1 : 0));
  assert.equal(judge(rowsOf((truth) => truth, { known })).reason, UNKNOWN_WALL);
});

test('cut-out check: one picture in thirty may miss a small limit, two in a row or a lost piece may not', () => {
  const good = Object.fromEntries(Object.keys(LIMITS).map((name) => [name, 0]));
  const run = (length, at) => Array.from({ length }, (_, i) => ({ ...good, known: 100, ...at[i] }));
  assert.equal(judge(run(30, { 4: { rim: 9 } })).ok, true);
  assert.equal(judge(run(30, { 4: { rim: 9 }, 5: { rim: 9 } })).ok, false);
  assert.equal(judge(run(30, { 4: { rim: 9 }, 20: { rim: 9 } })).ok, false);
  assert.equal(judge(run(90, { 4: { rim: 9 }, 20: { rim: 9 }, 60: { rim: 9 } })).ok, true);
  assert.equal(judge(run(90, { 4: { lost: 900 } })).ok, false);
  assert.equal(judge(run(1, { 0: { halo: 0.4 } })).ok, false, 'the one picture of a print must be clean');
  assert.deepEqual(judge(run(30, { 4: { rim: 9 } })).over, { rim: 1 });
});

test('cut-out check: a thin rim in all pictures is refused, and a wall a little beside its place', () => {
  const run = (halo) => halo.map((value) => ({ known: 100, halo: value }));
  // measured on the trial: a rim of 3 px is 0.17 in the middle picture, a true cut-out 0
  assert.deepEqual(judge(run(Array(30).fill(0.17))), { ok: false, over: { halo: 30 }, reason: NOT_CLEAN });
  assert.equal(judge(run(Array.from({ length: 30 }, (_, i) => (i < 12 ? 0.25 : 0)))).ok, true, 'some of them, as a moving hand has');
  assert.equal(judge(run([0.17])).ok, false);
  // and a wall that lies 12 px beside its place: 0.23 percent of it looks different, 0.02 where it lies right
  assert.equal(judge([{ known: 100, wallOff: 0.23 }]).reason, OTHER_WALL);
});
