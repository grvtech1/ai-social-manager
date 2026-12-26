// The compositor on made-up charts: an untouched frame, the edges of a part, blur that follows the speed, and a whip that
// is made of its two shots only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { planFootage } from '../src/footage-fx/index.js';
import { WORDS, clip, snap, whip, zoom } from './footage-fx-helpers.js';
import { difference, noBrowser, openPage } from './footage-fx-browser.js';

const W = 270;
const H = 480;
const partFor = (effect) => planFootage({ clip: clip(), words: WORDS, effects: [effect] }).parts[0];

/** Draws the given part frames with the chart (or the two shots) as sources; returns { frames: [{ n, data }], sources }. */
async function drawn(page, part, frames, { moments, join = part.hook === 'over' } = {}) {
  const got = await page(async ({ part, frames, moments, join, W, H }) => {
    const rt = await window.compositor(part, W, H);
    const sources = join ? { a: window.shot(W, H, 'old'), b: window.shot(W, H, 'new') } : { a: window.chart(W, H) };
    const out = [];
    for (const k of frames) {
      const { moments: n } = rt.draw(k, sources, moments ? { moments } : {});
      out.push({ n, data: window.base64(rt.read()) });
    }
    const info = rt.info;
    rt.close();
    return { info, frames: out, sources: Object.fromEntries(Object.entries(sources).map(([k, s]) => [k, window.base64(s.data)])) };
  }, { part, frames, moments, join, W, H });
  return {
    info: got.info,
    frames: got.frames.map((f) => ({ n: f.n, data: Buffer.from(f.data, 'base64') })),
    sources: Object.fromEntries(Object.entries(got.sources).map(([k, s]) => [k, Buffer.from(s, 'base64')])),
  };
}

/** How many pixels along row y are neither of the two levels of an edge chart: the width of what is blurred. */
const between = (data, y) => Array.from({ length: W }, (_, x) => data[(y * W + x) * 4]).filter((v) => v > 45 && v < 210).length;

test('runtime', { skip: noBrowser, timeout: 100_000 }, async (t) => {
  const page = await openPage(t);

  await t.test('it says what draws, and that the test path is emulated', async () => {
    const { info } = await drawn(page, partFor(zoom('fx1', 10)), [0]);
    assert.equal(info.software, true, info.renderer);
  });

  await t.test('the first and last frame of every part are the pictures next to it', async () => {
    for (const effect of [zoom('fx1', 10, 10, 'big'), snap('fx1', 10, 10, 'big', { feel: 'springy' }), whip('fx1', 33), whip('fx1', 33, 33, { direction: 'up' })]) {
      const part = partFor(effect);
      const { frames, sources } = await drawn(page, part, [0, part.frames - 1]);
      const what = `${effect.effect} ${JSON.stringify(effect.params)}`;
      assert.deepEqual(frames.map((f) => f.n), [1, 1], what);
      assert.ok(difference(frames[0].data, sources.a).most <= 2, `${what} first: ${difference(frames[0].data, sources.a).most}`);
      assert.ok(difference(frames[1].data, sources.b ?? sources.a).most <= 2, `${what} last: ${difference(frames[1].data, sources.b ?? sources.a).most}`);
    }
  });

  await t.test('blur grows with the speed and there is none when still', async () => {
    const part = partFor(whip('fx1', 33, 33, { feel: 'soft' }));
    // one hard edge in the old shot: its width on the way tells how far it smears
    const widths = await page(async ({ part, W, H }) => {
      const rt = await window.compositor(part, W, H);
      const edge = window.picture(W, H, (u) => (u < 0.9 ? [20, 20, 20] : [235, 235, 235]));
      const flat = window.picture(W, H, () => [235, 235, 235]);
      const out = [0, 2, 3, 4].map((k) => { const { moments } = rt.draw(k, { a: edge, b: flat }); return { moments, data: window.base64(rt.read()) }; });
      rt.close();
      return out;
    }, { part, W, H });
    const [still, slow, faster, fastest] = widths.map((w) => between(Buffer.from(w.data, 'base64'), 240));
    assert.equal(still, 0);
    assert.ok(slow > 0 && faster > slow && fastest > faster, `${[slow, faster, fastest]}`);
    assert.ok(widths[3].moments > widths[1].moments && widths[0].moments === 1, `${widths.map((w) => w.moments)}`);
  });

  await t.test('a whip is made of its two shots only: nothing mirrored, nothing made up', async () => {
    const planned = partFor(whip('fx1', 33, 33, { fringe: 0 }));
    const part = { ...planned, scene: { ...planned.scene, grain: 0 } }; // grain is noise on all three colours
    const all = Array.from({ length: part.frames }, (_, k) => k);
    const { frames } = await drawn(page, part, all);
    for (const [k, { data }] of frames.entries()) {
      assert.ok(data.every((v, i) => i % 4 !== 1 || v <= 1), `frame ${k} has green, which neither shot has`);
    }
    // drawn as one sharp moment, each column is a column of the old shot slid left, or of the new one behind it
    const [one] = (await drawn(page, { ...part, scene: { ...part.scene, shutter: 0 } }, [5])).frames;
    const slid = (x) => ((one.data[x * 4] > 30 ? 'old' : 'new'));
    const columns = Array.from({ length: W }, (_, x) => ({ shot: slid(x), level: one.data[x * 4] + one.data[x * 4 + 2] }));
    const seam = columns.findIndex((c) => c.shot === 'new');
    assert.ok(seam > 10 && seam < W - 10, `the seam is at ${seam}`);
    assert.ok(columns.every((c, x) => c.shot === (x < seam ? 'old' : 'new')), 'one seam');
    const level = (x) => 60 + ((x + 0.5) / W) * 180; // the ramp of either shot at column x
    for (const [x, c] of columns.entries()) {
      const source = c.shot === 'old' ? x + (W - seam) : x - seam;
      if (Math.abs(x - seam) > 2) assert.ok(Math.abs(c.level - level(source)) <= 4, `column ${x} is ${c.level}, ${c.shot} column ${source} is ${level(source)}`);
    }
  });
});
