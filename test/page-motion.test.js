// Page B-roll motion (src/media/page-motion.js): the camera over a captured page, the timing of each
// highlight on the spoken word, and the rendered clip itself.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Resvg } from '@resvg/resvg-js';
import { drawPage } from '../src/media/page-pixels.js';
import { camAt, cameraFacts, cardEntry, fitCardToPage, pageGeometry, planCamera, renderPageClip, resolvePageSpec, toScreen } from '../src/media/page-motion.js';
import { cardStyle } from '../src/media/card-style.js';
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

// 17 Oct (review 102): a camera off the edge of the captured page showed a white band beside or above the page.
const onPage = (cam, page, view, focus) => {
  const left = cam.cx - focus.x / cam.z;
  const right = cam.cx + (view.w - focus.x) / cam.z;
  const top = cam.cy - focus.y / cam.z;
  const bottom = cam.cy + (view.h - focus.y) / cam.z;
  return left >= -0.5 && right <= page.w + 0.5 && top >= -0.5 && bottom <= page.h + 0.5;
};

test('planCamera: the view never leaves the page sideways either (lines at the far left and right)', () => {
  const marks = [
    { rects: [[700, 300, 190, 22]], block: [690, 280, 205, 60], at: 1.0, dur: 0.8 },
    { rects: [[4, 700, 160, 22]], block: [0, 690, 170, 60], at: 3.0, dur: 0.8 },
    { rects: [[760, 1300, 130, 22]], block: [750, 1290, 145, 60], at: 5.0, dur: 0.8 },
  ];
  for (const focus of [FOCUS, { x: 465, y: 181 }]) {
    const keys = planCamera({ page: PAGE, view: VIEW, focus, marks, duration: 7, lineH: 22 });
    for (let t = 0; t <= 7; t += 0.05) {
      const cam = camAt(keys, t);
      assert.ok(onPage(cam, PAGE, VIEW, focus), `view off the page at ${t.toFixed(2)} s: ${JSON.stringify(cam)}`);
    }
  }
});

test('planCamera: a page narrower than the view is zoomed to fill its width (no band at the sides)', () => {
  const page = { w: 400, h: 1400 };
  for (const marks of [[], [{ rects: [[20, 100, 300, 22]], block: [10, 90, 320, 60], at: 1.0, dur: 0.8 }]]) {
    const keys = planCamera({ page, view: VIEW, focus: FOCUS, marks, duration: 3, lineH: 22 });
    for (let t = 0; t <= 3; t += 0.1) {
      const cam = camAt(keys, t);
      assert.ok(cam.z * page.w >= VIEW.w - 0.5, `page not filling the width at ${t.toFixed(1)} s (z ${cam.z})`);
      assert.ok(onPage(cam, page, VIEW, FOCUS), `view off the page at ${t.toFixed(1)} s`);
    }
  }
});

test('fitCardToPage: a short page gets a card of its own height, centred where the card was (no band, nothing cut)', () => {
  // 17 Oct (review 104): the Fox Business card showed a short page in a tall card, half of it empty. Zooming in
  // until the page fills the height would cut a wide headline off at the sides instead.
  const g = pageGeometry({ w: 1080, h: 1920, safe: { x: 72, y: 220, w: 858, h: 1230 } });
  assert.equal(fitCardToPage(g, { w: 900, h: 2400 }), g, 'a page taller than the view keeps its card');
  const page = { w: 900, h: 500 };
  const f = fitCardToPage(g, page);
  assert.equal(f.view.w, g.view.w);
  assert.equal(f.view.h, Math.round((page.h * g.view.w) / page.w));
  assert.equal(g.card.h - f.card.h, g.view.h - f.view.h, 'the card loses what the view loses');
  assert.ok(Math.abs(f.card.y + f.card.h / 2 - (g.card.y + g.card.h / 2)) <= 1, 'centred where the card was');
  assert.equal(f.view.y, f.card.y + f.card.bar);
  assert.ok(f.focus.y > 0 && f.focus.y < f.view.h, 'the focus point is inside the view');
  assert.ok(f.chipY > f.card.y && f.chipY < f.card.y + f.card.h, 'the source chip is inside the card');
  assert.equal(g.view.h, pageGeometry({ w: 1080, h: 1920, safe: { x: 72, y: 220, w: 858, h: 1230 } }).view.h, 'the geometry passed in is not changed');
  for (const marks of [[], [{ rects: [[20, 100, 860, 22]], block: [10, 90, 880, 60], at: 1.0, dur: 0.8 }]]) {
    const keys = planCamera({ page, view: f.view, focus: f.focus, marks, duration: 3, lineH: 22 });
    for (let t = 0; t <= 3; t += 0.1) {
      const cam = camAt(keys, t);
      assert.ok(cam.z * page.w >= f.view.w - 0.5, `the width is not filled at ${t.toFixed(1)} s`);
      assert.ok(onPage(cam, page, f.view, f.focus), `view off the page at ${t.toFixed(1)} s: ${JSON.stringify(cam)}`);
    }
  }
});

test('cardEntry: the card is opaque from its first frame and settles within 0.32 s', () => {
  // 15–17 Oct: a card fading in from transparent left the first frames after a cut empty or see-through.
  for (const t of [0, 0.05, 0.1, 0.2, 0.32, 1]) assert.equal(cardEntry(t, 1).alpha, 1, `alpha at ${t}`);
  assert.ok(cardEntry(0, 1).dy > 0, 'it rises into place');
  assert.equal(cardEntry(0.32, 1).dy, 0);
  assert.ok(cardEntry(0.1, 1).dy < cardEntry(0, 1).dy);
});

test('planCamera: a new card holds its first framing ~1 s before the camera moves (no zoom while it arrives)', () => {
  // PLAYBOOK §20 (review 104): a camera that zoomed as a card entered cropped a wide headline before anyone read it.
  const cases = [
    [{ ...MARK_A, at: 0.4 }, { ...MARK_B, at: 3.0 }], // too early to move to: the card opens on it
    [{ ...MARK_A, at: 1.2 }, MARK_B],
    [{ ...MARK_A, at: 1.7 }, MARK_B], // just enough room: the move is squeezed, not started early
    [MARK_A, MARK_B],
    [],
  ];
  for (const marks of cases) {
    const keys = planCamera({ page: PAGE, view: VIEW, focus: FOCUS, marks, duration: 7, lineH: 22 });
    const c0 = camAt(keys, 0);
    for (let t = 0; t <= 1.0; t += 0.05) {
      const c = camAt(keys, t);
      assert.ok(Math.abs(Math.log(c.z / c0.z)) < 0.015, `zoom changed at ${t.toFixed(2)} s (first mark at ${marks[0]?.at})`);
      assert.ok(Math.hypot((c.cx - c0.cx) * c.z, (c.cy - c0.cy) * c.z) < 4, `camera panned at ${t.toFixed(2)} s (first mark at ${marks[0]?.at})`);
    }
    for (const m of marks) for (const r of m.rects) assert.ok(inside(camAt(keys, m.at), r), `line ${r} in view at ${m.at} s`);
  }
});

test('cameraFacts: a view off the page is measured in screen px; the planned camera never leaves it', () => {
  const ctx = { page: PAGE, view: VIEW, focus: FOCUS };
  // Hand-made keys at z 1.2 (the 1008 px view shows 840 of the page's 900 px) that start against the left
  // edge and drift 25 page px past it at 1 s: a 30 px white band on screen.
  const bad = [{ t: 0, cx: 420, cy: 250, z: 1.2 }, { t: 1, cx: 395, cy: 250, z: 1.2 }, { t: 2, cx: 420, cy: 250, z: 1.2 }];
  const f = cameraFacts(bad, ctx, 2);
  assert.ok(Math.abs(f.offPagePx - 30) < 0.01, `band ${f.offPagePx}`);
  assert.equal(f.offPageAt, 1);
  assert.ok(f.firstMoveAt > 0 && f.firstMoveAt < 1);
  const keys = planCamera({ page: PAGE, view: VIEW, focus: FOCUS, marks: [MARK_A, MARK_B], duration: 7, lineH: 22 });
  const g = cameraFacts(keys, ctx, 7);
  assert.ok(g.offPagePx <= 0.5, `planned camera off the page by ${g.offPagePx} px at ${g.offPageAt} s`);
  assert.ok(g.firstMoveAt >= 1.0, `first move at ${g.firstMoveAt} s`);
  const still = cameraFacts([{ t: 0, cx: 450, cy: 700, z: 1.2 }], ctx, 3);
  assert.deepEqual(still, { offPagePx: 0, offPageAt: null, firstMoveAt: null });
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
      sceneWords: null, duration: 1.6, frame, style: cardStyle('blue'),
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

test('drawPage: the half-size copy of a new still is never enlarged; a still captured before is drawn as before', () => {
  const plain = (side, tone) => ({ rgba: Buffer.alloc(side * side * 4, tone), w: side, h: side });
  const used = (scale, z) => {
    const dst = Buffer.alloc(8 * 8 * 4);
    drawPage(dst, 8, 8, { full: plain(64, 200), half: plain(32, 100), scale }, { cx: 10, cy: 10, z }, { view: { x: 0, y: 0, w: 8, h: 8 }, focus: { x: 4, y: 4 } }, 0, 1, []);
    return dst[0] === 100 ? 'half' : 'full';
  };
  assert.equal(used(2, 1.3), 'half');
  assert.equal(used(2, 1.5), 'full');
  assert.equal(used(3, 1.4), 'half');
  assert.equal(used(3, 1.6), 'full', 'the half copy holds 1.5 picture pixels for each page pixel: at 1.6 it would be enlarged');
});
