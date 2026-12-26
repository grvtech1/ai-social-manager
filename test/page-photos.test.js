// What "Hide the photos on the page" may hide (src/media/page-pixels.js, applied by page-motion.js createPageScene):
// only real pictures, never a flat box with a headline over it, and never a line he marked, while private
// details and phrases he chose to blur stay hidden whatever else says. All pages here are drawn by the test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPageScene, resolvePageSpec, toScreen } from '../src/media/page-motion.js';
import { cardStyle } from '../src/media/card-style.js';

const SIDE = 400;
const FRAME = { w: 1080, h: 1920, safe: { x: 72, y: 240, w: 860, h: 1100 }, bottom: 1500 };
const T = 1.5; // the card is in and nothing has been typed yet

/** A white page as RGBA; `paint(box, fn)` colours a box with fn(x, y) -> grey. */
function page() {
  const rgba = Buffer.alloc(SIDE * SIDE * 4, 255);
  const paint = ([x0, y0, w, h], fn) => {
    for (let y = y0; y < y0 + h; y += 1) {
      for (let x = x0; x < x0 + w; x += 1) rgba.fill(fn(x, y), (y * SIDE + x) * 4, (y * SIDE + x) * 4 + 3);
    }
  };
  return { rgba, paint };
}

const black = () => 0;
/** Upright stripes, 4 px white and 4 px black: "letters" a 9 px mosaic cannot keep. */
const stripes = (x) => (x % 8 < 4 ? 255 : 0);

/** How different neighbouring stripes still are on screen, at page height `y` from x = `from`: [lowest, highest] of 6 pairs. */
function contrast({ rgba, meta, spec, at = T }, from, y) {
  const resolved = resolvePageSpec({ meta, spec, sceneWords: null, duration: 6 });
  const scene = createPageScene({ still: { rgba, w: SIDE, h: SIDE }, meta, resolved, frame: FRAME, duration: 6, style: cardStyle('blue') });
  const frame = scene.frameAt(at);
  const g = scene.geometry;
  const red = (px, py) => {
    const [sx, sy] = toScreen(scene.cameraAt(at), g.focus, px, py);
    assert.ok(sx >= 0 && sy >= 0 && sx < g.view.w && sy < g.view.h, `page point ${px},${py} is in view`);
    return frame[(Math.round(g.view.y + sy) * g.w + Math.round(g.view.x + sx)) * 4];
  };
  const start = Math.ceil(from / 8) * 8;
  const pairs = [0, 1, 2, 3, 4, 5].map((i) => Math.abs(red(start + i * 8 + 2, y) - red(start + i * 8 + 6, y)));
  return [Math.min(...pairs), Math.max(...pairs)];
}

const sharp = (case_, x, y, what) => assert.ok(contrast(case_, x, y)[0] > 180, `${what} is readable (${contrast(case_, x, y)})`);
const hidden = (case_, x, y, what) => assert.ok(contrast(case_, x, y)[1] < 90, `${what} is hidden (${contrast(case_, x, y)})`);

const metaOf = ({ words = [], images = [], pii = [], fields = [] }) => ({
  url: 'https://example.com/a', finalUrl: 'https://example.com/a', title: 'A made-up page', css: { w: SIDE, h: SIDE }, scale: 1,
  words, blocks: [[20, 20, 360, 360]], images, pii, fields,
});

test('a flat box with a headline over it is not a picture: the headline stays readable', () => {
  const p = page();
  const box = [40, 40, 320, 100];
  p.paint(box, black);
  p.paint([60, 70, 240, 24], stripes);
  const case_ = { rgba: p.rgba, meta: metaOf({ words: [['Headline', 60, 70, 240, 24, 0]], images: [box] }), spec: { marks: [] } };
  sharp(case_, 120, 82, 'the headline');
});

test('a photo with no words stays hidden', () => {
  const p = page();
  const box = [40, 200, 320, 120];
  p.paint(box, stripes);
  const case_ = { rgba: p.rgba, meta: metaOf({ images: [box] }), spec: { marks: [] } };
  hidden(case_, 120, 260, 'the photo');
});

test('a mostly flat box with a small picture in it stays hidden', () => {
  const p = page();
  const box = [40, 40, 320, 100];
  p.paint(box, black);
  p.paint([150, 60, 80, 40], stripes);
  const case_ = { rgba: p.rgba, meta: metaOf({ images: [box] }), spec: { marks: [] } };
  hidden(case_, 152, 80, 'the small picture');
});

test('a large plain box with one short line of small print in it is still a picture (a scan or a chat screenshot)', () => {
  const p = page();
  const box = [40, 40, 320, 300];
  p.paint(box, () => 255);
  p.paint([200, 250, 48, 8], stripes); // under 0.3 % of the box
  const case_ = { rgba: p.rgba, meta: metaOf({ images: [box] }), spec: { marks: [] } };
  hidden(case_, 200, 254, 'the small print');
});

test('a marked line over a photo is readable with its whole mosaic blocks; the photo and other words stay hidden', () => {
  const p = page();
  const box = [40, 40, 320, 220];
  p.paint(box, stripes);
  const meta = metaOf({ words: [['Marked', 60, 80, 200, 24, 0], ['Other', 60, 200, 200, 24, 0]], images: [box] });
  const case_ = { rgba: p.rgba, meta, spec: { marks: [{ text: 'Marked' }] } };
  sharp(case_, 100, 92, 'the marked line');
  sharp(case_, 100, 78, 'the rest of a block the line reaches into'); // blocks start at y 40 + 9k: 76..84 holds y 78 and 80
  hidden(case_, 100, 140, 'the photo beside it');
  hidden(case_, 100, 212, 'the line he did not mark');
});

test('the field a click or typing uses stays readable over a photo', () => {
  const p = page();
  const box = [40, 40, 320, 220];
  p.paint(box, stripes);
  const meta = metaOf({ images: [box], fields: [[60, 100, 200, 40, 'input', false]] });
  const case_ = { rgba: p.rgba, meta, spec: { marks: [], type: { field: 0, text: 'abc' } }, at: 0.8 }; // before the typing draws over it
  sharp(case_, 100, 120, 'the field');
  hidden(case_, 100, 220, 'the photo below it');
});

test('a private detail inside a flat box stays hidden', () => {
  const p = page();
  const box = [40, 40, 320, 100];
  p.paint(box, black);
  p.paint([60, 70, 240, 24], stripes);
  const meta = metaOf({ words: [['someone@example.com', 60, 70, 240, 24, 0]], images: [box], pii: [[60, 70, 240, 24, 'email']] });
  hidden({ rgba: p.rgba, meta, spec: { marks: [] } }, 120, 82, 'the email address');
});

test('privacy wins over a marked line: a private detail and a phrase he chose to blur stay hidden', () => {
  const p = page();
  const box = [40, 40, 320, 220];
  p.paint(box, stripes);
  const words = [['someone@example.com', 60, 80, 200, 24, 0], ['Secret', 60, 200, 200, 24, 0]];
  const meta = metaOf({ words, images: [box], pii: [[60, 80, 200, 24, 'email']] });
  const case_ = { rgba: p.rgba, meta, spec: { marks: [{ text: 'someone@example.com' }, { text: 'Secret' }], blur: ['Secret'] } };
  hidden(case_, 100, 92, 'the marked private detail');
  hidden(case_, 100, 212, 'the marked phrase he chose to blur');
});

test('with the photos not hidden at all, every part is as captured (the samples are where they should be)', () => {
  const p = page();
  const box = [40, 40, 320, 220];
  p.paint(box, stripes);
  const meta = metaOf({ words: [['Marked', 60, 80, 200, 24, 0]], images: [box] });
  const case_ = { rgba: p.rgba, meta, spec: { marks: [{ text: 'Marked' }], blurImages: false } };
  for (const y of [78, 92, 140, 212]) sharp(case_, 100, y, `row ${y}`);
});
