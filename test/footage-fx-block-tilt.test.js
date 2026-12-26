// Tilt card: the picture lies down as a print on the desk and comes back up as exactly the picture it was.
import test from 'node:test';
import assert from 'node:assert/strict';
import { planFootage } from '../src/footage-fx/index.js';
import { viewAt } from '../src/footage-fx/runtime/state.js';
import { WORDS, anchor, clip } from './footage-fx-helpers.js';
import { noBrowser, openPage } from './footage-fx-browser.js';

const tilt = (extra = {}) => ({ id: 'fx1', effect: 'tilt', v: 1, anchor: anchor(10, 13), params: {}, ...extra });
const plan = (extra = {}, effects = [tilt()]) => planFootage({ clip: clip(extra), words: WORDS, effects });

test('it lies down, rests on the desk while he says the words, and is back before the part ends', () => {
  const { parts: [part], notes } = plan();
  assert.deepEqual(notes, []);
  const card = Array.from({ length: part.frames }, (_, k) => viewAt(part.scene, k)[3]);
  assert.deepEqual([card[0], card.at(-1), Math.max(...card)], [0, 0, 1]);
  assert.ok(card.filter((v) => v === 1).length >= 12, 'held');
  const top = card.indexOf(1);
  assert.ok(card.slice(1, top + 1).every((v, i) => v >= card[i]) && card.slice(top).every((v, i, all) => !i || v <= all[i - 1]));
  assert.ok(part.frames >= 36);
});

test('it is refused where the picture changes too soon, and under a page', () => {
  assert.match(plan({ cuts: [100] }).notes[0].message, /too soon/);
  assert.match(plan({ pages: [{ startFrame: 95, frames: 60 }] }).notes[0].message, /./);
});

test('drawn: the picture first and last, a print with paper round it on the desk between', { skip: noBrowser, timeout: 100_000 }, async (t) => {
  const page = await openPage(t);
  const [part] = plan().parts;
  const seen = await page(async (part) => {
    const rt = await window.compositor(part, 270, 480);
    const source = window.chart(270, 480);
    const draw = (k) => { rt.draw(k, { a: source }); return rt.read(); };
    const first = window.base64(draw(0)) === window.base64(source.data);
    const last = window.base64(draw(part.frames - 1)) === window.base64(source.data);
    const held = draw(Math.floor(part.frames / 2));
    const corner = [held[(12 * 270 + 12) * 4], held[(12 * 270 + 12) * 4 + 1], held[(12 * 270 + 12) * 4 + 2]];
    rt.close();
    return { first, last, corner };
  }, part);
  assert.deepEqual([seen.first, seen.last], [true, true]);
  const [r, g, b] = seen.corner;
  assert.ok(r > 190 && g > 180 && b > 160 && r > b, `the desk in the corner: ${seen.corner}`);
});
