// Golden pictures, one or two per block: generated charts and a generated page at 270x480, no person, software path.
// The tolerance was chosen from measurements on 25 Dec 2026 on these four frames. The same frame drawn by a real graphics
// chip (Intel, D3D11) and by the software rasteriser differs by at most 1 of 255 in any value, 0.03 on average. A real
// mistake is larger: one frame off differs by 0.6 on average even on the slow held drift, and by 5 to 40 while moving.
// So: mean at most 0.25 (8 times the spread between rasterisers), almost no value further than 8.
// After a change that is meant to alter the picture: look at the new ones, then run with UPDATE_GOLDEN=1.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { planFootage } from '../src/footage-fx/index.js';
import { ON_PAGE, ON_SCREEN, WORDS, anchor, clip, whip, zoom } from './footage-fx-helpers.js';
import { difference, noBrowser, openPage } from './footage-fx-browser.js';

const DIR = path.resolve(fileURLToPath(import.meta.url), '../fixtures/footage-fx');
const MOST_MEAN = 0.25;
const MOST_FAR = 0.001; // share of colour values that differ by more than 8
// Letters are drawn by the browser, and their soft edges differ a little from one computer to the next: measured 27 Dec 2026,
// 0.12 % of the values, by at most 25, only along the letters. A wrong word, place or size is far above this.
const MOST_FAR_LETTERS = 0.003;

const part = (...effects) => planFootage({ clip: clip(), words: WORDS, effects }).parts[0];
const printed = (id, name, first, last, extra) => ({ id, effect: name, v: 1, anchor: anchor(first, last), params: {}, ...extra });
const marked = { page: ON_PAGE.page, box: { words: ON_PAGE.box.words.slice(7, 13) } };
const SHOTS = [
  { name: 'zoom-moving', part: part(zoom('fx1', 10, 10, 'big')), k: 5 },
  { name: 'zoom-held', part: part(zoom('fx1', 10, 16, 'big')), k: 30 },
  { name: 'whip-leaving', part: part(whip('fx1', 33)), k: 4 },
  { name: 'whip-arriving', part: part(whip('fx1', 33)), k: 8 },
  { name: 'page-marked', part: part(printed('fx1', 'page', 10, 17, ON_PAGE), printed('fx2', 'marker', 10, 14, marked)), k: 33, printed: ON_PAGE.box.words },
  { name: 'marker-on-picture', part: part(printed('fx1', 'marker', 10, 12, ON_SCREEN)), k: 30 },
  { name: 'stamp-contact', part: part(printed('fx1', 'stamp', 10, 12, { params: { word: 'never' } })), k: 4, lettered: true },
  { name: 'tear-leaving', part: part(printed('fx1', 'tear', 33, 33)), k: 6 },
  { name: 'circle-on-picture', part: part(printed('fx1', 'circle', 10, 12, ON_SCREEN)), k: 30 },
  { name: 'roll-between', part: part(printed('fx1', 'roll', 33, 33)), k: 6 },
  { name: 'tag-contact', part: part(printed('fx1', 'tag', 10, 10, { params: { number: '2' } })), k: 3, lettered: true },
  { name: 'tilt-lies', part: part(printed('fx1', 'tilt', 10, 10)), k: 18 },
];

const FONT = fs.readFileSync(new URL('../assets/fonts/Inter_800ExtraBold.ttf', import.meta.url)).toString('base64');
const farShare = (a, b) => a.reduce((n, v, i) => n + (i % 4 !== 3 && Math.abs(v - b[i]) > 8 ? 1 : 0), 0) / ((a.length / 4) * 3);

test('golden pictures on the software path', { skip: noBrowser, timeout: 100_000 }, async (t) => {
  const page = await openPage(t);
  for (const shot of SHOTS) {
    await t.test(shot.name, async () => {
      const png = await page(async ({ part, k, printed, font }) => {
        const rt = await window.compositor(part, 270, 480, printed && window.printed(part.scene.page, printed), font);
        const sources = part.hook === 'over' ? { a: window.chart(270, 480), b: window.shot(270, 480, 'new') } : { a: window.chart(270, 480) };
        rt.draw(k, sources);
        const out = await window.toPng(rt.read(), 270, 480);
        rt.close();
        return out;
      }, { ...shot, font: shot.lettered ? FONT : null });
      const file = path.join(DIR, `${shot.name}.png`);
      if (process.env.UPDATE_GOLDEN) fs.writeFileSync(file, Buffer.from(png, 'base64'));
      const [now, kept] = await page(async (both) => Promise.all(both.map((text) => window.fromPng(text))), [png, fs.readFileSync(file).toString('base64')]);
      const [a, b] = [Buffer.from(now, 'base64'), Buffer.from(kept, 'base64')];
      assert.ok(difference(a, b).mean <= MOST_MEAN, `mean difference ${difference(a, b).mean.toFixed(3)}`);
      assert.ok(farShare(a, b) <= (shot.lettered ? MOST_FAR_LETTERS : MOST_FAR), `${(100 * farShare(a, b)).toFixed(2)} % of values are far off`);
    });
  }
});
