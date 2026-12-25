// Block: the footage. An untouched frame comes out as it went in; an enlarged one keeps its edges sharp.
import test from 'node:test';
import assert from 'node:assert/strict';
import { difference, noBrowser, openPage } from './footage-fx-browser.js';

const still = (peak) => ({
  id: 'fx', hook: 'under', startFrame: 1, frames: 10, inputs: { a: { role: 'presenter', first: 1, count: 10, holdLast: false } },
  moments: 1, sounds: [], notes: [],
  scene: {
    v: 1, shutter: 0.6, fringe: 0, room: 1.3, grain: 0, seed: 1, join: null,
    camera: peak === 1 ? [] : [{ focus: [0.5, 0.5], peak, rise: { at: -100, frames: 1, motion: 'glide' }, drift: { at: 100, perFrame: 0 }, fall: { at: 100, frames: 1 } }],
  },
});

test('footage block', { skip: noBrowser, timeout: 60_000 }, async (t) => {
  const page = await openPage(t);
  const draw = async (part) => page(async ({ part }) => {
    const rt = await window.compositor(part, 270, 480);
    // one hard edge a quarter of the way across, and the usual chart
    const edge = window.picture(270, 480, (u) => (u < 0.5 ? [30, 30, 30] : [220, 220, 220]));
    const chart = window.chart(270, 480);
    const get = (source) => { rt.draw(3, { a: source }); return window.base64(rt.read()); };
    const out = { edge: get(edge), chart: get(chart), source: window.base64(chart.data) };
    rt.close();
    return out;
  }, { part });

  await t.test('untouched: the same bytes', async () => {
    const got = await draw(still(1));
    assert.equal(difference(Buffer.from(got.chart, 'base64'), Buffer.from(got.source, 'base64')).most, 0);
  });

  await t.test('enlarged 1.25 times, a hard edge stays within two pixels', async () => {
    const row = Buffer.from((await draw(still(1.25))).edge, 'base64').subarray(240 * 270 * 4, 241 * 270 * 4);
    const soft = Array.from({ length: 270 }, (_, x) => row[x * 4]).filter((v) => v > 49 && v < 201).length;
    assert.ok(soft <= 2, `the edge is ${soft} pixels wide`);
  });
});
