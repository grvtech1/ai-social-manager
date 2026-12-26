// The small contact prints of the effects library (public/v5/features/edit/fx-strips/<effect>.webp): three moments of each
// effect (before, on the way, landed), drawn by the engine's own compositor over a drawn scene with the cartoon presenter.
// No real person, no real page. Run again when a recipe's look changes:
//   node scripts/gen-fx-strips.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { planFootage } from '../src/footage-fx/index.js';
import { RECIPES } from '../src/footage-fx/recipes/index.js';
import { openPage } from '../test/footage-fx-browser.js';
import { ON_PAGE, WORDS, anchor, clip, passageOf } from '../test/footage-fx-helpers.js';

const ROOT = path.resolve(fileURLToPath(import.meta.url), '../..');
const OUT = path.join(ROOT, 'public/v5/features/edit/fx-strips');
const read64 = (file) => fs.readFileSync(path.join(ROOT, file)).toString('base64');
const HIM = [{ x: 260, y: 700, w: 560, h: 520 }, { x: 0, y: 1220, w: 1080, h: 700 }]; // where the drawn presenter stands
const NEAR = [{ x: 305, y: 830, w: 340, h: 460 }, { x: 0, y: 1290, w: 1080, h: 630 }]; // and drawn closer, for what goes behind him
const effect = (name, first, params = {}, extra = {}) => ({ id: name, effect: name, v: RECIPES[name].v, anchor: anchor(first, first + 2), params, by: 'owner', ...extra });
const MARKED = { page: ON_PAGE.page, box: { words: ON_PAGE.box.words.slice(7, 13) } };
const LOOPED = { page: ON_PAGE.page, box: { words: ON_PAGE.box.words.slice(9, 11) } }; // a loop goes round a word or two

/** For each recipe: the effects that make its part, and the three part frames that show it. */
const SHOTS = {
  zoom: { effects: [effect('zoom', 10, { size: 'big' })], at: [0, 7, 24] },
  push: { effects: [effect('push', 10, { size: 'big' })], at: [0, 16, 44] },
  snap: { effects: [effect('snap', 10, { size: 'big' })], at: [0, 3, 14] },
  whip: { effects: [effect('whip', 33)], at: [0, 6, 99] },
  page: { effects: [effect('page', 10, {}, ON_PAGE)], at: [1, 7, 36] },
  marker: { effects: [effect('page', 10, {}, ON_PAGE), effect('marker', 10, {}, MARKED)], at: [12, 24, 48] },
  stamp: { effects: [effect('stamp', 10, { word: 'NEW', size: 'big' }, { box: passageOf([[1, 300]], { x: 240, y: 420, h: 90 }) })], at: [0, 4, 16] },
  circle: { effects: [effect('page', 10, {}, ON_PAGE), effect('circle', 10, {}, LOOPED)], at: [12, 24, 48] },
  tag: { effects: [effect('tag', 10, { number: '2' })], at: [0, 4, 20] },
  tear: { effects: [effect('tear', 33)], at: [0, 5, 99] },
  roll: { effects: [effect('roll', 33)], at: [0, 7, 99] },
  tilt: { effects: [effect('tilt', 10)], at: [0, 6, 20] },
  wallword: { effects: [effect('wallword', 10, { word: 'ROOTS', size: 'big' })], at: [0, 9, 40] },
  wallpage: { effects: [effect('wallpage', 10, { size: 'big' }, ON_PAGE)], at: [0, 12, 60] },
  freeze: { effects: [effect('freeze', 10, { edge: 'wide' })], at: [2, 20, 30] },
};

/** Runs in the page: draws the two made-up shots, then the three frames of one part, side by side. */
async function strip({ part, at, me, font, page, words }) {
  const [W, H] = [270, 480];
  const blob = (text, type) => new Blob([Uint8Array.from(atob(text), (c) => c.charCodeAt(0))], { type });
  const bitmap = await createImageBitmap(blob(me, 'image/webp'));
  const tall = part.inputs.him ? 440 : 290; // drawn closer for the effects behind him, so they are seen to be behind
  const figure = (g) => g.drawImage(bitmap, (W - tall) / 2, H - (tall * bitmap.height) / bitmap.width + 6, tall, (tall * bitmap.height) / bitmap.width);
  const scene = (other, empty = false) => {
    const c = new OffscreenCanvas(W, H);
    const g = c.getContext('2d');
    g.fillStyle = other ? '#DCE8F2' : '#EFE6D0';
    g.fillRect(0, 0, W, H);
    g.fillStyle = '#8A7A58';
    g.fillRect(0, 150, W, 7);
    for (const [x, w, h, ink] of [[20, 22, 64, '#C0342B'], [46, 16, 52, '#1F2A5C'], [66, 26, 70, '#FFD23F'], [196, 48, 44, '#12688F']]) { g.fillStyle = ink; g.fillRect(x, 150 - h, w, h); }
    if (other) {
      g.fillStyle = '#FFFDF6';
      g.fillRect(30, 190, 210, 250);
      g.fillStyle = '#16140F';
      [46, 120, 80, 170].forEach((h, i) => g.fillRect(52 + i * 45, 420 - h, 30, h));
    } else if (!empty) figure(g);
    return { data: new Uint8Array(g.getImageData(0, 0, W, H).data.buffer), width: W, height: H };
  };
  // the effects behind him get a true cut-out of the drawn presenter and his empty wall, as the video would
  const behind = Boolean(part.inputs.him);
  const cutOut = () => {
    const g = new OffscreenCanvas(W, H).getContext('2d');
    figure(g);
    const pixels = g.getImageData(0, 0, W, H).data;
    return { data: new Uint8Array(W * H).map((_, i) => pixels[4 * i + 3]), width: W, height: H };
  };
  const paper = part.inputs.page ? window.printed(page, words) : undefined;
  const rt = await window.compositor(part, W, H, paper, font, behind ? scene(false, true) : undefined);
  const out = new OffscreenCanvas(324, 186);
  const g = out.getContext('2d');
  g.imageSmoothingQuality = 'high';
  const sources = part.hook === 'over' ? { a: scene(false), b: scene(true) } : { a: scene(false), ...(behind ? { him: cutOut() } : {}) };
  for (let i = 0; i < at.length; i += 1) {
    const k = Math.min(at[i], part.frames - 1);
    if (part.scene.print && i) rt.draw(part.scene.print.still, sources); // the print is made of the frame it holds
    rt.draw(k, sources);
    g.drawImage(await createImageBitmap(new ImageData(new Uint8ClampedArray(rt.read()), W, H)), i * 110, 0, 104, 185);
  }
  rt.close();
  return window.base64(new Uint8Array(await (await out.convertToBlob({ type: 'image/webp', quality: 0.82 })).arrayBuffer()));
}

const cleanups = [];
const page = await openPage({ after: (fn) => cleanups.push(fn) });
try {
  const [me, font] = [read64('public/v5/look/me.webp'), read64('assets/fonts/Inter_800ExtraBold.ttf')];
  fs.mkdirSync(OUT, { recursive: true });
  for (const id of Object.keys(RECIPES)) {
    const shot = SHOTS[id];
    if (!shot) throw new Error(`No strip is described for ${id}.`);
    const planned = planFootage({ clip: clip({ cutOut: true, him: { boxes: RECIPES[id].needs.includes('him') ? NEAR : HIM } }), words: WORDS, effects: shot.effects });
    const part = planned.parts[0];
    if (!part) throw new Error(`${id} was not planned: ${planned.notes.map((n) => n.message).join(' ')}`);
    const webp = Buffer.from(await page(strip, { part, at: shot.at, me, font: part.scene.stamps || part.scene.tags || part.scene.behind?.letters ? font : null, page: part.scene.page ?? ON_PAGE.page, words: ON_PAGE.box.words }), 'base64');
    fs.writeFileSync(path.join(OUT, `${id}.webp`), webp);
    console.log(id, part.frames, 'frames,', webp.length, 'bytes');
  }
} finally {
  for (const done of cleanups) await done();
}
