// Page B-roll motion (src/media/page-motion.js): the camera over a captured page, the timing of each
// highlight on the spoken word, and the rendered clip itself.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Resvg } from '@resvg/resvg-js';
import { camAt, pageGeometry, planCamera, renderPageClip, resolvePageSpec, toScreen } from '../src/media/page-motion.js';
import { probe } from '../src/media/ffmpeg.js';
import { runBinary, locateFfmpeg } from '../src/media/ffmpeg.js';

const PAGE = { w: 900, h: 1400 };
const VIEW = { w: 1008, h: 900 };
const FOCUS = { x: 504, y: 300 };
const MARK_A = { rects: [[100, 300, 600, 22], [100, 328, 300, 22]], block: [90, 280, 700, 120], at: 2.0, dur: 1.0 };
const MARK_B = { rects: [[120, 900, 500, 22]], block: [90, 880, 700, 80], at: 5.0, dur: 0.8 };

const inside = (cam, rect, view = VIEW, focus = FOCUS) => {
  const [x0, y0] = toScreen(cam, focus, rect[0], rect[1]);
  const [x1, y1] = toScreen(cam, focus, rect[0] + rect[2], rect[1] + rect[3]);
  return x0 >= -0.5 && y0 >= -0.5 && x1 <= view.w + 0.5 && y1 <= view.h + 0.5;
};

test('planCamera: each highlight is fully in view when it starts, with its whole column', () => {
  const keys = planCamera({ page: PAGE, view: VIEW, focus: FOCUS, marks: [MARK_A, MARK_B], duration: 7, lineH: 22 });
  assert.equal(keys[0].t, 0);
  assert.equal(keys.at(-1).t, 7);
  for (let i = 1; i < keys.length; i += 1) assert.ok(keys[i].t > keys[i - 1].t, 'key times rise');
  for (const m of [MARK_A, MARK_B]) {
    const cam = camAt(keys, m.at);
    for (const r of m.rects) assert.ok(inside(cam, r), `mark line ${r} in view at ${m.at}s`);
    assert.ok(inside(cam, m.block), 'its column (block) fits too');
  }
});

test('planCamera: with the focus point left of centre (the safe area), the whole column still fits', () => {
  // As in a real split clip: the safe area is left of the card's middle (the platform's buttons are on the right).
  const focus = { x: 465, y: 181 };
  const col = { rects: [[300, 76, 430, 21]], block: [145, 0, 615, 330], at: 1.5, dur: 1 };
  const keys = planCamera({ page: PAGE, view: VIEW, focus, marks: [col], duration: 4, lineH: 21 });
  const cam = camAt(keys, 1.5);
  const [x0] = toScreen(cam, focus, col.block[0], 0);
  const [x1] = toScreen(cam, focus, col.block[0] + col.block[2], 0);
  assert.ok(x0 >= 23.5 && x1 <= VIEW.w - 23.5, `column from ${x0.toFixed(1)} to ${x1.toFixed(1)} in a ${VIEW.w} px view`);
});

test('planCamera: the line just highlighted stays whole when the next one is close below it', () => {
  // A wide two-line headline, then a short line right under it (a news article's standfirst).
  const headline = { rects: [[11, 24, 833, 53], [11, 77, 830, 53]], block: [11, 20, 840, 120], at: 0.6, dur: 1.5 };
  const standfirst = { rects: [[11, 144, 476, 25]], block: [11, 140, 880, 30], at: 3.7, dur: 1.2 };
  const keys = planCamera({ page: PAGE, view: VIEW, focus: { x: 465, y: 181 }, marks: [headline, standfirst], duration: 8, lineH: 22 });
  const cam = camAt(keys, 3.7);
  for (const r of [...headline.rects, ...standfirst.rects]) assert.ok(inside(cam, r, VIEW, { x: 465, y: 181 }), `line ${r} whole at 3.7 s`);
});

test('planCamera: zoom stays readable and bounded; the view never leaves the page', () => {
  const keys = planCamera({ page: PAGE, view: VIEW, focus: FOCUS, marks: [MARK_A, MARK_B], duration: 7, lineH: 22 });
  for (let t = 0; t <= 7; t += 0.1) {
    const cam = camAt(keys, t);
    assert.ok(cam.z >= 0.3 && cam.z <= 2.4, `zoom ${cam.z} at ${t}`);
    const top = cam.cy - FOCUS.y / cam.z;
    const bottom = cam.cy + (VIEW.h - FOCUS.y) / cam.z;
    assert.ok(top >= -0.5, `top edge ${top} at ${t}`);
    assert.ok(bottom <= PAGE.h + 0.5, `bottom edge ${bottom} at ${t}`);
  }
});

test('planCamera: a line wider than the view is still shown whole (fit beats readability)', () => {
  const wide = { rects: [[10, 400, 880, 18]], block: [0, 390, 900, 40], at: 1.5, dur: 1 };
  const keys = planCamera({ page: PAGE, view: { w: 600, h: 500 }, focus: { x: 300, y: 200 }, marks: [wide], duration: 3, lineH: 18 });
  const cam = camAt(keys, 1.5);
  assert.ok(inside(cam, wide.rects[0], { w: 600, h: 500 }, { x: 300, y: 200 }));
});

test('planCamera: no highlights → a slow move from the top of the page; deterministic', () => {
  const a = planCamera({ page: PAGE, view: VIEW, focus: FOCUS, marks: [], duration: 4, lineH: 20 });
  const b = planCamera({ page: PAGE, view: VIEW, focus: FOCUS, marks: [], duration: 4, lineH: 20 });
  assert.deepEqual(a, b);
  const start = camAt(a, 0);
  assert.ok(Math.abs(start.cy - FOCUS.y / start.z) < 1, 'starts at the top of the page');
  assert.notDeepEqual(camAt(a, 0), camAt(a, 4), 'it moves');
});

test('camAt: eases between keys and holds outside them', () => {
  const keys = [{ t: 0, cx: 0, cy: 0, z: 1 }, { t: 1, cx: 100, cy: 50, z: 2 }];
  assert.deepEqual(camAt(keys, -1), { cx: 0, cy: 0, z: 1 });
  assert.deepEqual(camAt(keys, 5), { cx: 100, cy: 50, z: 2 });
  const mid = camAt(keys, 0.5);
  assert.ok(Math.abs(mid.cx - 50) < 1e-9 && Math.abs(mid.z - Math.SQRT2) < 1e-9, 'symmetric ease; zoom interpolated on a log scale');
  assert.ok(camAt(keys, 0.1).cx < 10, 'slow start');
});

// [text, x, y, w, h, block]
const WORDS = [
  ['The', 40, 60, 40, 20, 0], ['tip', 90, 60, 30, 20, 0], ['was', 130, 60, 40, 20, 0], ['flagged', 180, 60, 70, 20, 0],
  ['as', 40, 90, 20, 20, 0], ['spam.', 70, 90, 50, 20, 0],
  ['Contact', 40, 200, 70, 20, 1], ['tips@phillypolice.com', 120, 200, 200, 20, 1],
];
const META = {
  url: 'https://example.com/news/a', finalUrl: 'https://www.example.com/news/a', title: 'A page',
  css: { w: 300, h: 300 }, scale: 1, words: WORDS, blocks: [[30, 50, 260, 70], [30, 190, 260, 40]],
  pii: [[120, 200, 200, 20, 'email']], images: [[200, 240, 80, 50]], fields: [[30, 260, 200, 30, 'input', true], [30, 260, 200, 30, 'input', false]],
};

test('resolvePageSpec: a highlight starts on its spoken word; one not on the page is reported', () => {
  const sceneWords = [{ text: 'tip', startRel: 0.4 }, { text: 'flagged', startRel: 1.25 }, { text: 'spam', startRel: 1.9 }];
  const r = resolvePageSpec({ meta: META, spec: { marks: [{ text: 'tip was flagged as spam', word: 'flagged' }, { text: 'not on this page' }] }, sceneWords, duration: 4 });
  assert.equal(r.marks.length, 1);
  assert.ok(Math.abs(r.marks[0].at - 1.2) < 1e-9, `starts as he says it (${r.marks[0].at})`);
  assert.equal(r.marks[0].rects.length, 2);
  assert.deepEqual(r.marks[0].block, META.blocks[0]);
  assert.deepEqual(r.missing, ['not on this page']);
  assert.ok(r.marks[0].dur >= 0.6 && r.marks[0].at + r.marks[0].dur <= 4 - 0.2);
});

test('resolvePageSpec: without spoken words the highlights are spread over the scene', () => {
  const r = resolvePageSpec({ meta: META, spec: { marks: [{ text: 'The tip' }, { text: 'as spam' }] }, sceneWords: null, duration: 6 });
  assert.equal(r.marks.length, 2);
  assert.ok(r.marks[0].at >= 0.5 && r.marks[0].at < r.marks[1].at && r.marks[1].at < 6 * 0.85);
});

test('resolvePageSpec: stamps follow their highlight; private details and photos are blurred, filled fields covered', () => {
  const r = resolvePageSpec({ meta: META, spec: { marks: [{ text: 'as spam' }], stamps: [{ text: 'Spam folder', kind: 'ok' }] }, sceneWords: null, duration: 5 });
  assert.equal(r.stamps.length, 1);
  assert.ok(r.stamps[0].at > r.marks[0].at + r.marks[0].dur - 1e-9);
  assert.deepEqual(r.stamps[0].anchor, r.marks[0].rects.at(-1));
  assert.deepEqual(r.blur.map((b) => b.slice(0, 4)), [[120, 200, 200, 20], [200, 240, 80, 50]]);
  assert.deepEqual(r.covers, [[30, 260, 200, 30]]);
  assert.equal(r.url, 'example.com');
  const noPhotos = resolvePageSpec({ meta: META, spec: { marks: [], blurImages: false }, sceneWords: null, duration: 5 });
  assert.deepEqual(noPhotos.blur.map((b) => b.slice(0, 4)), [[120, 200, 200, 20]]);
});

test('pageGeometry: the card fills the frame inside its margins; the focus point is in the safe area', () => {
  const g = pageGeometry({ w: 1080, h: 1100, safe: { x: 72, y: 88, w: 858, h: 486 } });
  assert.ok(g.card.x >= 0 && g.card.x + g.card.w <= 1080 && g.card.y >= 0 && g.card.y + g.card.h <= 1100);
  assert.equal(g.view.y, g.card.y + g.card.bar);
  const fy = g.view.y + g.focus.y;
  const fx = g.view.x + g.focus.x;
  assert.ok(fy > 88 && fy < 88 + 486, 'focus y in the safe band');
  assert.ok(fx > 72 && fx < 72 + 858, 'focus x in the safe band');
});

function stillPng(dir) {
  // A white page with dark "text" bars where the words are, so a highlight on white shows yellow.
  const bars = WORDS.map(([, x, y, w, h]) => `<rect x="${x}" y="${y + 6}" width="${w}" height="${h - 12}" fill="#111"/>`).join('');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="300" height="300"><rect width="300" height="300" fill="#fff"/>${bars}</svg>`;
  const file = path.join(dir, 'still.png');
  fs.writeFileSync(file, new Resvg(svg).render().asPng());
  return file;
}

async function frameRgb(file, t, w, h) {
  const { ffmpeg } = locateFfmpeg();
  const raw = path.join(path.dirname(file), `f_${t}.rgb`);
  await runBinary(ffmpeg, ['-hide_banner', '-y', '-ss', String(t), '-i', file, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', raw]);
  const buf = fs.readFileSync(raw);
  return (x, y) => [buf[(y * w + x) * 3], buf[(y * w + x) * 3 + 1], buf[(y * w + x) * 3 + 2]];
}

test('renderPageClip: renders the clip at its size and length, with the highlight drawn in yellow', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-page-'));
  try {
    const frame = { w: 360, h: 320, safe: { x: 24, y: 30, w: 300, h: 230 } };
    const r = await renderPageClip({
      dir, index: 0, still: { file: stillPng(dir), meta: META }, spec: { marks: [{ text: 'tip was flagged as spam' }], stamps: [{ text: 'Spam', kind: 'ok' }] },
      sceneWords: null, duration: 1.6, frame, colors: { background: '#0B1020', surface: '#161E3A', primary: '#7C5CFF', accent: '#22D3EE', text: '#F5F7FF', muted: '#A9B1D6', warning: '#FBBF24', success: '#34D399', danger: '#F87171' },
    });
    const info = await probe(r.file);
    const v = info.streams.find((s) => s.codec_type === 'video');
    assert.equal(v.width, 360);
    assert.equal(v.height, 320);
    assert.ok(Math.abs(Number(info.format.duration) - 1.6) < 0.1, `length ${info.format.duration}`);
    assert.equal(r.frames, 48);
    assert.deepEqual(r.missing, []);
    assert.ok(r.sounds.some((s) => s.kind === 'pop'), 'a pop for the stamp');
    // At the end the whole first line is highlighted: a white gap between two words there is yellow.
    const pick = await frameRgb(r.file, 1.5, 360, 320);
    const [m] = r.marks;
    const cam = r.cameraAt(1.5);
    const g = r.geometry;
    // Between "was" (ends at 170) and "flagged" (starts at 180), on the first line (y 60..80).
    const [sx, sy] = toScreen(cam, g.focus, 175, 70);
    const px = pick(Math.round(g.view.x + sx), Math.round(g.view.y + sy));
    assert.ok(px[0] > 180 && px[1] > 150 && px[2] < 140, `highlight yellow, got ${px}`);
    assert.ok(m.rects.length === 2);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
