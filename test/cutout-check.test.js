// The check of a cut-out, on a drawn figure whose true cut-out is known: the true one passes, planted faults are refused.
import test from 'node:test';
import assert from 'node:assert/strict';
import { calm, fastParts, faultsOf, judge, LIMITS, measured, NOT_CLEAN, offWall, ON_COPY, OTHER_WALL, placeOf, TOO_ALIKE, trembleOf, UNKNOWN_WALL } from '../src/media/cutout/check.js';
import { layPicture } from '../src/media/cutout/light.js';
import { blur, grown, shrunk } from '../src/media/cutout/pixels.js';
import { draw, SIZE } from './cutout-helpers.js';

const { width, height } = SIZE;
const count = width * height;
const area = measured(SIZE);
const placed = (x, y, w, h) => measured(SIZE, placeOf(SIZE, { x, y, width: w, height: h }));
const wall = layPicture(new Float32Array(count * 3), draw({ him: false, noise: 0 }).picture, SIZE);
const soften = (alpha, sigma) => Uint8Array.from(blur(alpha, SIZE, sigma), Math.round);
/** The cut-out with its solid part made larger or smaller, its edge soft again. */
const resized = (alpha, change, r) => soften(change(alpha.map((v) => (v > 127 ? 1 : 0)), SIZE, r).map((v) => v * 255), 0.7);
const aside = (alpha, by) => alpha.map((_, i) => (i % width >= by ? alpha[i - by] : 0));
const boxed = (alpha, [left, top, w, h], value) => alpha.map((v, i) => { const [x, y] = [i % width, Math.floor(i / width)]; return x >= left && x < left + w && y >= top && y < top + h ? value : v; });

const drawn = new Map(); // three pictures in a row and what they say by themselves, drawn once for each way of moving
function shotsOf(step, shirt, edge, chair) {
  const way = `${step} ${shirt} ${edge} ${chair}`;
  if (!drawn.has(way)) {
    const shots = [0, 1, 2].map((k) => draw({ side: k * step, seed: 10 + k, shirt, edge, chair }));
    const greys = shots.map((s) => calm(s.picture, area.size));
    drawn.set(way, shots.map((s, k) => ({ ...s, grey: greys[k], off: offWall(s.picture, wall, SIZE, area.size), fast: fastParts(greys[k], greys.filter((_, j) => Math.abs(j - k) === 1), area.size) })));
  }
  return drawn.get(way);
}

/** The numbers of three pictures in a row, each cut out by `cut(truth, k)`, looked at in the window of `at`. */
function rowsOf(cut, { step = 0, shirt = null, edge = 1.6, chair = false, known = null, behind = null, mixed = 0, at = area } = {}) {
  const shots = shotsOf(step, shirt, edge, chair);
  const alphas = shots.map((s, k) => cut(s.truth, k));
  return shots.map((s, k) => ({
    ...faultsOf({ alpha: alphas[k], off: behind ? offWall(s.picture, behind, SIZE, area.size) : s.off, known, fast: s.fast, mixed, picture: s.picture }, at),
    ...(k === 1 ? trembleOf(alphas, shots.map((x) => x.grey), at, mixed) : { flicker: null, pop: 0 }),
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

test('cut-out check: a light shirt in front of the light wall: what is missing is seen, and too light a shirt is not guessed at', () => {
  const missing = { 'a hole': (a) => boxed(a, [150, 480, 60, 60], 0), 'a shoulder and an arm': (a) => boxed(a, [0, 260, 120, 380], 0) };
  for (const shirt of [60, 44, 36]) {
    assert.deepEqual(judge(rowsOf((truth) => truth, { shirt })), { ok: true, over: {}, reason: null }, `${shirt} levels`);
    for (const [name, plant] of Object.entries(missing)) assert.equal(judge(rowsOf(plant, { shirt })).reason, NOT_CLEAN, `${shirt} levels, without ${name}`);
  }
  for (const shirt of [25, 18]) assert.equal(judge(rowsOf((truth) => truth, { shirt })).reason, TOO_ALIKE, `${shirt} levels`);
});

test('cut-out check: dark clothes out of focus: their wide soft edge is not a strip cut off him, a real one is seen', () => {
  const byTheModel = (alpha) => alpha.map((v) => Math.min(255, Math.max(0, Math.round(127 + 2.5 * (v - 127))))); // its edge is harder than the camera's
  const verdict = (plant) => judge(rowsOf((truth) => plant(byTheModel(truth)), { edge: 8 }));
  assert.deepEqual(verdict((alpha) => alpha), { ok: true, over: {}, reason: null });
  assert.equal(verdict((alpha) => resized(alpha, shrunk, 2)).reason, NOT_CLEAN);
});

test('cut-out check: the whole picture counts, and with a place only what lies around it', () => {
  const half = (a) => boxed(a, [0, 420, 180, 220], 0); // the left half of his body is gone
  assert.equal(judge(rowsOf(half)).ok, false, 'a print shows all of him');
  assert.deepEqual(judge(rowsOf(half, { at: placed(80, 60, 200, 120) })), { ok: true, over: {}, reason: null });
  assert.equal(judge(rowsOf(half, { at: placed(20, 400, 120, 60) })).ok, false);
  // a lamp goes on in the far corner of the room, in one picture
  const lamp = (truth, k) => (k === 1 ? boxed(truth, [300, 20, 44, 44], 255) : truth);
  assert.equal(judge(rowsOf(lamp)).ok, false);
  assert.equal(judge(rowsOf(lamp, { at: placed(20, 180, 120, 120) })).ok, true);
});

test('cut-out check: a print passes with a chair beside him that the empty wall does not show, a cut through him there does not', () => {
  const chair = (cut) => judge(rowsOf(cut, { chair: true }));
  assert.deepEqual(chair((truth) => truth), { ok: true, over: {}, reason: null });
  const broken = { 'a hole': [150, 520, 50, 50, 0], 'one side gone': [0, 420, 120, 220, 0], 'nothing below his chest': [0, 500, 360, 140, 0], 'a piece of wall kept': [6, 470, 60, 90, 255] };
  for (const [name, [x, y, w, h, value]] of Object.entries(broken)) assert.equal(chair((truth) => boxed(truth, [x, y, w, h], value)).reason, NOT_CLEAN, name);
  // a word beside the chair would lie half behind it
  assert.equal(judge(rowsOf((truth) => truth, { chair: true, at: placed(290, 480, 60, 60) })).ok, false);
});

test('cut-out check: the thin end of a smeared hand is not a piece of him gone, a hand that is gone is', () => {
  const [shot] = shotsOf(0, null, 1.6, false);
  const beside = (i) => i % width >= 232 && i % width < 262 && i >= 215 * width && i < 245 * width;
  const lost = (levels, moves) => faultsOf({ ...shot, alpha: shot.truth, known: null, off: shot.off.map((v, i) => (beside(i) ? levels : v)), fast: shot.fast.map(() => moves) }, area).lost;
  assert.equal(lost(40, 1), 0);
  assert.ok(lost(40, 0) > LIMITS.lost && lost(80, 1) > LIMITS.lost, `${lost(40, 0)} ${lost(80, 1)}`);
});

test('cut-out check: a hand that is held up belongs to him, also when the arm to it is below the window', () => {
  const window = placed(0, 60, 360, 120);
  assert.ok(window.size.height < 420, 'the arm is not seen');
  const up = (truth) => boxed(truth, [30, 110, 24, 400], 255);
  assert.equal(rowsOf(up, { at: window })[1].loose, 0);
  const hanging = (truth) => boxed(truth, [30, 110, 24, 60], 255);
  assert.ok(rowsOf(hanging, { at: window })[1].loose > LIMITS.loose);
});

test('cut-out check: a place is taken on a grid, and one that cannot be read is the whole picture', () => {
  assert.deepEqual(placeOf(SIZE, { x: 70, y: 65, width: 100, height: 40 }), { left: 60, top: 60, right: 180, bottom: 120 });
  assert.deepEqual(placeOf(SIZE, { x: 75, y: 61, width: 100, height: 50 }), placeOf(SIZE, { x: 70, y: 65, width: 100, height: 40 }));
  assert.deepEqual(placeOf(SIZE, { x: -40, y: 600, width: 900, height: 900 }), { left: 0, top: 600, right: 360, bottom: 640 });
  for (const box of [null, undefined, {}, { x: 1, y: 2, width: 3 }, { x: 0, y: 0, width: NaN, height: 5 }]) assert.equal(placeOf(SIZE, box), null);
  assert.deepEqual([measured(SIZE).size, measured(SIZE).place], [SIZE, null]);
});

test('cut-out check: the soft copy above his picture is not judged, only an effect on it where he shows', () => {
  const none = (truth) => boxed(truth, [0, 0, width, 160], 0); // his head begins at row 131: that part is the copy's
  assert.equal(judge(rowsOf(none)).ok, false);
  assert.deepEqual(judge(rowsOf(none, { mixed: 180 })), { ok: true, over: {}, reason: null });
  assert.equal(judge(rowsOf(none, { mixed: 180, at: placed(120, 120, 120, 60) })).reason, ON_COPY);
  assert.equal(judge(rowsOf(none, { mixed: 180, at: placed(0, 0, 60, 120) })).ok, true, 'on the copy, but not where he is');
});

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
