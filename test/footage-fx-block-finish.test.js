// Block: the finish. Grain only where enlarging or blur took the camera's own away, at about its level; none at rest.
import test from 'node:test';
import assert from 'node:assert/strict';
import { grainSigma } from '../src/footage-fx/blocks/finish.js';
import { noBrowser, openPage } from './footage-fx-browser.js';

test('finish: no noise is added at rest; more when the picture is enlarged or blurred, never more than the camera had', () => {
  assert.equal(grainSigma(2, 1, 0), 0);
  assert.ok(grainSigma(2, 1 / 1.25, 0) > grainSigma(2, 1 / 1.08, 0));
  assert.ok(grainSigma(2, 1, 40) > grainSigma(2, 1, 4));
  assert.ok(grainSigma(2, 0.5, 1000) <= 2);
});

const enlarged = (grain) => ({
  id: 'fx', hook: 'under', startFrame: 1, frames: 10, inputs: { a: { role: 'presenter', first: 1, count: 10, holdLast: false } },
  moments: 1, sounds: [], notes: [],
  scene: {
    v: 1, shutter: 0.6, fringe: 0, room: 1.3, grain, seed: 1, join: null,
    camera: [{ focus: [0.5, 0.5], peak: 1.25, rise: { at: -100, frames: 1, motion: 'glide' }, drift: { at: 100, perFrame: 0 }, fall: { at: 100, frames: 1 } }],
  },
});

test('finish: an enlarged flat picture gets the noise level it lost, and each frame its own grain', { skip: noBrowser, timeout: 60_000 }, async (t) => {
  const page = await openPage(t);
  const sigma = 4 / 255; // a camera noisier than his, so that 8-bit rounding does not hide it
  const got = await page(async ({ part }) => {
    const rt = await window.compositor(part, 270, 480);
    const flat = window.picture(270, 480, () => [128, 128, 128]);
    const out = [2, 3].map((k) => { rt.draw(k, { a: flat }); return window.base64(rt.read()); });
    rt.close();
    return out;
  }, { part: enlarged(sigma) });
  const [first, second] = got.map((s) => Buffer.from(s, 'base64'));
  const red = Array.from({ length: first.length / 4 }, (_, i) => first[i * 4]);
  const mean = red.reduce((s, v) => s + v, 0) / red.length;
  const spread = Math.sqrt(red.reduce((s, v) => s + (v - mean) ** 2, 0) / red.length);
  const lost = 255 * sigma * Math.sqrt(1 - 1 / 1.25 ** 2);
  assert.ok(Math.abs(mean - 128) < 0.5, `mean ${mean}`);
  assert.ok(Math.abs(spread - lost) < 0.2 * lost, `spread ${spread.toFixed(2)}, wanted ${lost.toFixed(2)}`);
  assert.notDeepEqual(first, second);
});
