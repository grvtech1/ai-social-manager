// Number tag: a pinned paper tag beside him, one under or over the other for a list, never on him or the zones.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { planFootage } from '../src/footage-fx/index.js';
import { tagPose } from '../src/footage-fx/blocks/tag.js';
import { stressFrame } from '../src/footage-fx/core/frames.js';
import { WORDS, anchor, clip } from './footage-fx-helpers.js';
import { noBrowser, openPage } from './footage-fx-browser.js';

const tag = (id, word, number, extra = {}) => ({ id, effect: 'tag', v: 1, anchor: anchor(word), params: { number }, ...extra });
const ZONES = [{ name: 'captions', x: 0, y: 1230, w: 1080, h: 300 }, { name: 'buttons', x: 930, y: 700, w: 150, h: 1000 }];
const plan = (effects, extra = {}, more = {}) => planFootage({ clip: clip({ zones: ZONES, ...extra }), words: WORDS, effects, ...more });
const tags = (result) => result.parts.flatMap((p) => (p.scene.tags ?? []).map((t) => ({ ...t, from: p.startFrame })));
const apart = (a, b) => a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y;

test('a tag is pinned on the stress of its word, swings and comes to rest', () => {
  const result = plan([tag('fx1', 10, '1')]);
  assert.deepEqual(result.notes, []);
  const [made] = tags(result);
  assert.equal(made.from + made.at + 2, stressFrame(WORDS[10]));
  assert.equal(made.number, '1');
  const swings = [0, 2, 4, 6, 20].map((j) => tagPose(made, made.at + j).turn - made.turn);
  assert.ok(swings[0] > 0 && swings[1] < 0 && swings[2] > 0, `it swings: ${swings}`);
  assert.equal(swings[3], swings[4]);
  assert.equal(tagPose(made, made.at - 1), null);
});

test('it is never on him, the captions or the buttons, for every place of his face', () => {
  let placed = 0;
  for (const x of [0.3, 0.42, 0.5, 0.6, 0.7]) {
    for (const y of [0.35, 0.4, 0.5]) {
      const result = plan([tag('fx1', 10, '3')], {}, { face: { x, y } });
      if (!result.parts.length) { assert.match(result.notes[0].message, /no free place/); continue; }
      placed += 1;
      const [{ box }] = tags(result);
      const head = { x: x * 1080 - 250, y: y * 1920 - 330, w: 500, h: 680 };
      const body = { x: x * 1080 - 330, y: y * 1920 + 350, w: 660, h: 1920 };
      const swung = { x: box.x - 30, y: box.y, w: box.w + 60, h: box.h + 20 };
      for (const keep of [head, body, ...ZONES]) assert.ok(apart(swung, keep), `${x},${y} covers ${JSON.stringify(keep)} with ${JSON.stringify(box)}`);
      assert.ok(box.x >= 0 && box.y >= 0 && box.x + box.w <= 1080);
    }
  }
  assert.ok(placed >= 13, `placed ${placed}`);
});

test('a list: the second and third tag find their own places while the first still hangs', () => {
  const result = plan([tag('fx1', 10, '1'), tag('fx2', 13, '2'), tag('fx3', 16, '3')]);
  assert.deepEqual(result.notes.filter((n) => !n.drawn), []);
  const made = tags(result);
  assert.deepEqual(made.map((t) => t.number), ['1', '2', '3']);
  for (let i = 0; i < 3; i += 1) for (let j = i + 1; j < 3; j += 1) assert.ok(apart(made[i].box, made[j].box), `${i} on ${j}`);
  // one column, read from the top down
  assert.deepEqual(made.map((t) => t.box.x), [made[0].box.x, made[0].box.x, made[0].box.x]);
  assert.ok(made[0].box.y < made[1].box.y && made[1].box.y < made[2].box.y, JSON.stringify(made.map((t) => t.box.y)));
});

test('drawn: nothing before it is pinned, a tag with its number after, only there', { skip: noBrowser, timeout: 100_000 }, async (t) => {
  const page = await openPage(t);
  const [part] = plan([tag('fx1', 10, '2')]).parts;
  const font = fs.readFileSync(new URL('../assets/fonts/Inter_800ExtraBold.ttf', import.meta.url)).toString('base64');
  const seen = await page(async ({ part, font }) => {
    const without = await window.compositor(part, 270, 480).then(() => '', (err) => err.message);
    const rt = await window.compositor(part, 270, 480, null, font);
    const source = window.chart(270, 480);
    const { box } = part.scene.tags[0];
    rt.draw(part.frames - 1, { a: source });
    const now = rt.read();
    rt.close();
    let [outside, paper, ink] = [0, 0, 0];
    for (let i = 0; i < now.length; i += 4) {
      const [x, y] = [((i / 4) % 270) * 4, Math.floor(i / 4 / 270) * 4];
      const near = x > box.x - 60 && x < box.x + box.w + 60 && y > box.y - 40 && y < box.y + box.h + 80;
      if (!near && Math.abs(now[i] - source.data[i]) > 4) outside += 1;
      if (near && now[i] > 225 && now[i + 1] > 215 && now[i + 2] > 195) paper += 1;
      if (near && now[i] > 150 && now[i + 1] < 90 && now[i + 2] < 90) ink += 1;
    }
    return { without, outside, paper, ink };
  }, { part, font });
  assert.match(seen.without, /No font/);
  assert.equal(seen.outside, 0);
  assert.ok(seen.paper > 500 && seen.ink > 60, JSON.stringify(seen));
});
