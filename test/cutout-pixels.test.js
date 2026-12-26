// The arithmetic under the cut-out, on small pictures whose answers are known, and how far a camera moved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { blur, countIn, depth, enlarge, grown, loose, opened, shrink, shrunk, sums } from '../src/media/cutout/pixels.js';
import { cameraShift, view } from '../src/media/cutout/camera.js';
import { greyOf } from '../src/media/cutout/light.js';
import { draw, SIZE } from './cutout-helpers.js';

const near = (a, b, by = 1e-4) => assert.ok(Math.abs(a - b) <= by, `${a} is not ${b}`);
const rows = (...lines) => Uint8Array.from(lines.join('').split(''), (c) => (c === '#' ? 1 : 0));
const text = (mask, width) => Array.from({ length: mask.length / width }, (_, y) => Array.from(mask.subarray(y * width, (y + 1) * width), (v) => (v ? '#' : '.')).join(''));

test('cut-out pixels: a smaller picture is the average of what each pixel covers, whole pixels or parts of them', () => {
  const four = Uint8Array.from({ length: 16 }, (_, i) => i);
  assert.deepEqual([...shrink(four, { width: 4, height: 4 }, { width: 2, height: 2 })], [2.5, 4.5, 10.5, 12.5]);
  const five = shrink(Uint8Array.from([10, 20, 30, 40, 50]), { width: 5, height: 1 }, { width: 2, height: 1 });
  near(five[0], (10 + 20 + 15) / 2.5);
  near(five[1], (15 + 40 + 50) / 2.5);
  const colours = shrink(Uint8Array.from([1, 9, 0, 0, 3, 7, 0, 0]), { width: 2, height: 1, step: 4, planes: 2, table: [0, 10, 0, 30, 0, 0, 0, 70, 0, 90] }, { width: 1, height: 1 });
  assert.deepEqual([...colours], [20, 80]);
});

test('cut-out pixels: a larger picture is smooth between the pixels of the small one', () => {
  assert.deepEqual([...enlarge(Float32Array.of(0, 10), { width: 2, height: 1 }, { width: 4, height: 1 })], [0, 2.5, 7.5, 10]);
  assert.deepEqual([...enlarge(Float32Array.of(7), { width: 1, height: 1 }, { width: 3, height: 2 })], [7, 7, 7, 7, 7, 7]);
});

test('cut-out pixels: blur keeps an even picture even, also when it reaches wider than the picture, and spreads one dot as a bell', () => {
  const size = { width: 9, height: 7 };
  for (const v of blur(new Float32Array(63).fill(5), size, 20)) near(v, 5, 1e-3);
  const wide = { width: 41, height: 41 };
  const dot = new Float32Array(41 * 41);
  dot[20 * 41 + 20] = 1;
  const soft = blur(dot, wide, 3);
  near(soft[20 * 41 + 20], 1 / (2 * Math.PI * 9), 2e-4);
  near(soft[20 * 41 + 23] / soft[20 * 41 + 20], Math.exp(-0.5), 1e-3);
  near(soft.reduce((a, v) => a + v, 0), 1, 1e-3);
  const flat = blur(dot, wide, 3, 1);
  near(flat[23 * 41 + 20] / flat[20 * 41 + 20], Math.exp(-4.5), 1e-3); // softer along the row than down it
});

test('cut-out pixels: a round brush grows a mask, eats it, and opening takes away what is thinner than the brush', () => {
  const size = { width: 9, height: 9 };
  const dot = new Uint8Array(81);
  dot[4 * 9 + 4] = 1;
  const disc = grown(dot, size, 3);
  assert.deepEqual(text(disc, 9), ['.........', '....#....', '..#####..', '.#######.', '.#######.', '.#######.', '..#####..', '....#....', '.........']);
  assert.deepEqual([...shrunk(disc, size, 3)], [...dot]);
  assert.equal(shrunk(new Uint8Array(81).fill(1), size, 3).every((v) => v === 1), true, 'the border of the picture eats nothing');
  const both = Uint8Array.from(disc, (v, i) => (v || Math.floor(i / 9) === 8 ? 1 : 0)); // a disc and a thin line
  assert.deepEqual([...opened(both, size, 3)], [...disc]);
});

test('cut-out pixels: each pixel knows how far the other kind is: straight, diagonal or a knight\'s move', () => {
  const size = { width: 12, height: 9 };
  const mask = new Uint8Array(108);
  mask[0] = 1;
  const far = depth(mask, size);
  near(far[0], 1);
  near(far[5], 5);
  near(far[3 * 12 + 3], 4.2, 1e-3);
  near(far[12 + 2], 2.1969, 1e-3);
  const half = depth(Uint8Array.from({ length: 108 }, (_, i) => (i % 12 >= 7 ? 1 : 0)), size);
  assert.deepEqual([...half.subarray(48, 60)], [7, 6, 5, 4, 3, 2, 1, 1, 2, 3, 4, 5]);
  assert.ok(depth(new Uint8Array(108), size)[50] > 1e5, 'far when there is no other kind');
});

test('cut-out pixels: a box is counted at once, and only what hangs together with the largest piece is not loose', () => {
  const size = { width: 8, height: 5 };
  const mask = rows('#......#', '.#....##', '..#.....', '#.......', '#..###..');
  const table = sums(mask, size);
  assert.equal(countIn(table, size, 1, 1, 1), 3);
  assert.equal(countIn(table, size, 7, 0, 1), 3, 'outside the picture there is nothing');
  assert.deepEqual(text(loose(mask, size), 8), ['.......#', '......##', '........', '#.......', '#..###..']);
  assert.deepEqual(text(loose(rows('#.#.#', '#.#.#', '#####'), { width: 5, height: 3 }), 5), ['.....', '.....', '.....'], 'three arms of one piece');
});

test('cut-out camera: a move of the camera is read to a tenth of a pixel, also with him in the picture, and noise is not a match', () => {
  const top = { width: SIZE.width, height: SIZE.height / 4 };
  const of = (what) => view(greyOf(draw(what).picture, top), top);
  const empty = of({ him: false, seed: 1 });
  for (const camera of [[0, 0], [3.4, -2.2], [-7.7, 5.1]]) {
    const { dx, dy, response } = cameraShift(empty, of({ camera, seed: 2, light: [0.93, 0.9, 0.95] }));
    near(dx, camera[0], 0.1);
    near(dy, camera[1], 0.1);
    assert.ok(response > 0.12, `response ${response}`);
  }
  const grain = view(Float32Array.from({ length: top.width * top.height }, (_, i) => (i * 7919) % 251), top);
  assert.ok(cameraShift(empty, grain).response < 0.12);
});
