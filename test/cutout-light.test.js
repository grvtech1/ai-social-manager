// The empty wall is brought to where the camera now looks from and into the light of the picture, from the wall around him.
import test from 'node:test';
import assert from 'node:assert/strict';
import { cameraShift } from '../src/media/cutout/camera.js';
import { cameraOf, knownAt, layPicture, layWall, matchLight, openWall, pictureOf, smallSize } from '../src/media/cutout/light.js';
import { grown, shrink } from '../src/media/cutout/pixels.js';
import { draw, SIZE } from './cutout-helpers.js';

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
  near(light.shift.dx, 3.4, 0.2);
  near(light.shift.dy, -2.2, 0.2);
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
