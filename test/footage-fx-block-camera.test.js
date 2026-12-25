// Block: the camera. The point it zooms around stays on the screen where it was; the move has no bump.
import test from 'node:test';
import assert from 'node:assert/strict';
import { cameraAt, zoomOf } from '../src/footage-fx/blocks/camera.js';

const move = (extra = {}) => ({
  focus: [0.4, 0.43], peak: 1.2,
  rise: { at: 2, frames: 8, motion: 'snappy' },
  drift: { at: 10, perFrame: 0.0002 },
  fall: { at: 60, frames: 12 },
  ...extra,
});

test('camera: the point it zooms around stays where it was on the screen, through the whole move', () => {
  for (let t = 0; t <= 80; t += 0.5) {
    const [s, tx, ty] = cameraAt([move()], t, 1.3);
    assert.ok(Math.abs(0.4 * s + tx - 0.4) < 1e-9 && Math.abs(0.43 * s + ty - 0.43) < 1e-9, `t ${t}`);
  }
});

test('camera: it drifts very slowly while it holds, and comes back without a bump', () => {
  for (const perFrame of [0.0002, -0.0002]) {
    const layer = move({ drift: { at: 10, perFrame } });
    const z = (t) => zoomOf(layer, t);
    const step = (t) => z(t + 1) - z(t);
    assert.ok(Math.abs(z(59) - z(30) - perFrame * 29) < 0.002, 'the drift while held');
    assert.ok(Math.abs(step(45)) * 30 < 0.01, 'under 1 % a second');
    for (let t = 30; t < 74; t += 1) assert.ok(Math.abs(step(t + 1) - step(t)) < 0.01, `the speed jumps at frame ${t}`); // a straight return would jump 0.018
    for (let t = 60; t < 72; t += 1) assert.ok(step(t) <= 1e-9, `it goes back one way only (frame ${t})`);
    assert.equal(z(72), 1);
    assert.equal(z(200), 1);
  }
});

test('camera: several zooms multiply, and together they stop at the limit around the same point', () => {
  const two = [move({ peak: 1.1, drift: { at: 10, perFrame: 0 } }), move({ peak: 1.1, drift: { at: 10, perFrame: 0 } })];
  assert.ok(Math.abs(1 / cameraAt(two, 30, 1.3)[0] - 1.21) < 1e-9);
  const [s, tx, ty] = cameraAt([move({ peak: 1.25 }), move({ peak: 1.25 })], 30, 1.3);
  assert.ok(Math.abs(1 / s - 1.3) < 1e-9);
  assert.ok(Math.abs(0.4 * s + tx - 0.4) < 1e-9 && Math.abs(0.43 * s + ty - 0.43) < 1e-9);
});

test('camera: no layers, no change', () => {
  assert.deepEqual(cameraAt([], 7, 1.3), [1, 0, 0]);
});
