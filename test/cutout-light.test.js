// The empty wall is brought to where the camera now looks from and into the light of the picture, from the wall around him.
import test from 'node:test';
import assert from 'node:assert/strict';
import { cameraShift } from '../src/media/cutout/camera.js';
import { cameraOf, knownAt, layPicture, layWall, matchLight, openWall, pictureOf, smallSize } from '../src/media/cutout/light.js';
import { grown, shrink } from '../src/media/cutout/pixels.js';
import { draw, random, SIZE } from './cutout-helpers.js';

const count = SIZE.width * SIZE.height;
const tensor = () => new Float32Array(count * 3);
const near = (a, b, by) => assert.ok(Math.abs(a - b) <= by, `${a} is not ${b}`);
/** Where he is, as a mask of the small copy. */
const around = (truth) => grown(Uint8Array.from(shrink(truth, SIZE, smallSize(SIZE)), (v) => (v > 3 ? 1 : 0)), smallSize(SIZE), 4);
/** The mean difference of the wall as laid and as it really is, where he is not. */
function off(laid, picture, truth) {
  let [sum, n] = [0, 0];
  for (let i = 0; i < count; i += 1) if (!truth[i]) for (let p = 0; p < 3; p += 1) { sum += Math.abs(laid[p * count + i] * 255 - picture[i * 4 + p]); n += 1; }
  return sum / n;
}

test('cut-out light: the wall is laid as this picture shows it, moved, warmer and brighter on one side', () => {
  const wall = openWall(draw({ him: false, noise: 0 }).picture, SIZE);
  const look = { camera: [3.4, -2.2], light: [1.04, 0.95, 0.86], tilt: 0.08 };
  const { picture, truth } = draw({ ...look, noise: 1, seed: 5 });
  const light = matchLight(wall, picture, around(truth));
  const { dx, dy, zoom } = light.shift; // read at the height of the poster and the shelf: the rest of the wall is plain
  near(dx + zoom * (0.16 - 0.5) * SIZE.width, 3.4, 0.5);
  near(dy + zoom * (0.17 - 0.5) * SIZE.height, -2.2, 0.3);
  const before = off(layWall(tensor(), wall, { ...light, shift: { dx: 0, dy: 0 }, gain: light.gain.map((g) => g.map(() => 1)) }), picture, truth);
  const after = off(layWall(tensor(), wall, light), picture, truth);
  assert.ok(before > 8, `without it the wall is ${before} away`);
  assert.ok(after < 2, `with it ${after}`);
});

test('cut-out light: a head high in the picture that moves is not taken for a move of the camera', () => {
  const size = SIZE;
  const [a, b] = [draw({ seed: 3 }), draw({ side: 40, seed: 4 })];
  const { dx, dy } = cameraShift(cameraOf(a.picture, size, around(a.truth)), cameraOf(b.picture, size, around(b.truth)));
  near(dx, 0, 0.2);
  near(dy, 0, 0.2);
});

test('cut-out light: his own colours do not change the wall: what may be him is left out', () => {
  const wall = openWall(draw({ him: false, noise: 0 }).picture, SIZE);
  const { picture, truth } = draw({ noise: 0 });
  const open = matchLight(wall, picture, around(truth));
  for (const plane of open.gain) for (const g of plane) near(g, 1, 0.02);
  const blind = matchLight(wall, picture, new Uint8Array(truth.length / 16));
  assert.ok(Math.min(...blind.gain[0]) < 0.9, 'taking him for wall would darken it');
});

test('cut-out light: a picture goes into the tensor and comes back as it was, and what is known moves with the camera', () => {
  const { picture } = draw({});
  assert.deepEqual(pictureOf(layPicture(tensor(), picture, SIZE), SIZE), picture);
  const known = Uint8Array.from({ length: count }, (_, i) => (i % SIZE.width < 100 ? 0 : 1));
  const wall = openWall(picture, SIZE, known);
  const moved = knownAt(wall, { dx: 6.3, dy: -1.8 });
  assert.equal(moved[5 * SIZE.width + 105], 0);
  assert.equal(moved[5 * SIZE.width + 106], 1);
  assert.equal(knownAt(openWall(picture, SIZE), { dx: 1, dy: 1 }), null);
});

test('cut-out light: the camera made the whole picture darker or brighter when he sat down, and the wall follows', () => {
  for (const [before, now] of [[[1, 1, 1], [0.8, 0.8, 0.82]], [[0.78, 0.8, 0.8], [1, 1, 1]]]) {
    const wall = openWall(draw({ him: false, noise: 0, light: before }).picture, SIZE);
    const { picture, truth } = draw({ light: now, tilt: 0.04, noise: 1, seed: 8 });
    const laid = off(layWall(tensor(), wall, matchLight(wall, picture, around(truth))), picture, truth);
    assert.ok(laid < 2, `${now[0]} after ${before[0]}: ${laid} away`);
  }
});

test('cut-out light: a lens that focuses on him shows the wall a little larger, and the wall follows', () => {
  const wall = openWall(draw({ him: false, noise: 0 }).picture, SIZE);
  for (const zoom of [1.008, 0.994]) {
    const { picture, truth } = draw({ zoom, camera: [0.5, -1.4], noise: 1, seed: 9 });
    const light = matchLight(wall, picture, around(truth));
    near((light.shift.zoom - (1 - 1 / zoom)) * (SIZE.width / 2), 0, 0.3); // pixels at the side of the picture
    const without = off(layWall(tensor(), wall, { ...light, shift: { ...light.shift, zoom: 0 } }), picture, truth);
    const laid = off(layWall(tensor(), wall, light), picture, truth);
    assert.ok(laid < 1.6 && laid < without, `${zoom}: ${laid} away, ${without} without the zoom`);
  }
});

test('cut-out light: a place of the wall that was never seen does not pull the rest beside its place', () => {
  const { picture: seen } = draw({ him: false, noise: 0 });
  const known = new Uint8Array(count).fill(1);
  for (let y = 60; y < 250; y += 1) for (let x = 262; x < 330; x += 1) { known[y * SIZE.width + x] = 0; for (let p = 0; p < 3; p += 1) seen[(y * SIZE.width + x) * 4 + p] = (x + y) % 60 < 30 ? 20 : 240; }
  const { picture, truth } = draw({ camera: [2, -1.5], noise: 1, seed: 6 });
  const { dx, dy, zoom } = matchLight(openWall(seen, SIZE, known), picture, around(truth)).shift;
  near(dx + zoom * (0.16 - 0.5) * SIZE.width, 2, 0.5);
  near(dy + zoom * (0.13 - 0.5) * SIZE.height, -1.5, 0.5);
});

test('cut-out light: a wall with nothing on it says nothing about a zoom', () => {
  const plain = (seed, him) => {
    const { picture, truth } = draw({ him, seed });
    const next = random(seed);
    for (let i = 0; i < count; i += 1) if (!truth[i]) for (let p = 0; p < 3; p += 1) picture[i * 4 + p] = 188 + Math.round(5 * next());
    return { picture, truth };
  };
  const { picture, truth } = plain(11, true);
  const { shift } = matchLight(openWall(plain(12, false).picture, SIZE), picture, around(truth));
  near(shift.zoom * (SIZE.width / 2), 0, 0.3);
});

test('cut-out light: what is known of the wall grows with it', () => {
  const known = Uint8Array.from({ length: count }, (_, i) => (i % SIZE.width < 100 ? 0 : 1));
  const wall = openWall(draw({ him: false }).picture, SIZE, known);
  const zoomed = knownAt(wall, { dx: 0, dy: 0, zoom: 0.05 }); // column 100 is 80 left of the middle: 80 / 0.95 = 84
  assert.equal(zoomed[5 * SIZE.width + 94], 0);
  assert.equal(zoomed[5 * SIZE.width + 97], 1);
});
