// Page close-up layout and marker strokes: pure, so every rule of "readable and nothing cut" is checked without a browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import { PAGE_RULES, pageLayout } from '../src/footage-fx/core/page-layout.js';
import { strokesAt } from '../src/footage-fx/blocks/marker.js';
import { markSegments } from '../src/footage-fx/core/marks.js';
import { onScreen, pageAt } from '../src/footage-fx/blocks/page.js';
import { planFootage } from '../src/footage-fx/index.js';
import { readEffect } from '../src/footage-fx/registry.js';
import { effectParamsSchema } from '../src/content/package-schema.js';
import { ON_PAGE, ON_SCREEN, PAGE, WORDS, anchor, clip, passageOf } from './footage-fx-helpers.js';

const inside = (box, outer, give = 0.01) => box.x >= outer.x - give && box.y >= outer.y - give
  && box.x + box.w <= outer.x + outer.w + give && box.y + box.h <= outer.y + outer.h + give;
const readingOrder = (boxes) => boxes.every((b, i) => i === 0 || b.y > boxes[i - 1].y + boxes[i - 1].h / 2 || (Math.abs(b.y - boxes[i - 1].y) < 1 && b.x > boxes[i - 1].x));
const linesOf = (boxes) => [...new Set(boxes.map((b) => Math.round(b.y)))];

test('short lines stay as they are on the page', () => {
  const given = passageOf([[4, 130], [3, 110]]);
  const made = pageLayout({ page: PAGE, ...given });
  assert.equal(made.reflowed, false);
  assert.equal(linesOf(made.words).length, 2);
  assert.ok(made.letter >= PAGE_RULES.letterLeast);
  const sheet = { x: 0, y: 0, ...made.sheet };
  assert.ok(made.words.every((w) => inside(w, sheet)) && made.tiles.every((t) => inside(t.to, sheet)));
});

test('long lines are set again from the same words: nothing cut, in order, readable', () => {
  const given = passageOf([[9, 130], [8, 130], [3, 130]]);
  const made = pageLayout({ page: PAGE, ...given });
  assert.equal(made.reflowed, true);
  assert.equal(made.words.length, 20);
  assert.ok(readingOrder(made.words), 'reading order');
  assert.ok(made.letter >= PAGE_RULES.letterLeast);
  assert.ok(made.sheet.w <= PAGE_RULES.sheetMost.w && made.sheet.h <= PAGE_RULES.sheetMost.h);
  const sheet = { x: 0, y: 0, ...made.sheet };
  assert.ok(made.words.every((w) => inside(w, sheet)), 'no word leaves the paper');
  // every tile holds its whole word, and no tile takes a piece of the next one
  given.words.forEach((word, i) => assert.ok(inside(word, { ...made.tiles[i].from, y: word.y, h: word.h }), `word ${i} is whole`));
  given.words.forEach((word, i) => assert.ok(given.words.every((other, j) => j === i || other.y !== word.y
    || made.tiles[i].from.x + made.tiles[i].from.w <= other.x || made.tiles[i].from.x >= other.x + other.w), `tile ${i} takes a neighbour`));
});

test('a heading that ends early stays on its own lines', () => {
  const given = passageOf([[5, 130], [9, 130], [8, 130]], { lengths: [0.6, 1, 0.9] });
  const made = pageLayout({ page: PAGE, ...given });
  assert.ok(made.words[5].y > made.words[4].y + made.words[4].h / 2, 'the sentence starts on a new line');
  assert.ok(made.words[5].x === made.words[0].x, 'at the left edge');
});

test('it says why a passage cannot be shown', () => {
  const long = passageOf([[10, 130], [10, 130], [10, 130]]);
  assert.match(pageLayout({ page: PAGE, ...long }).refuse, /at most 25 words/);
  const short = passageOf([[5, 130]]);
  assert.match(pageLayout({ page: PAGE, passage: { ...short.passage, w: short.passage.w - 60 }, words: short.words }).refuse, /cuts a word/);
  assert.match(pageLayout({ page: PAGE, passage: short.passage, words: [] }).refuse, /Pick a passage/);
  const giant = { passage: { x: 0, y: 0, w: 1700, h: 40 }, words: [{ x: 0, y: 0, w: 1700, h: 36 }] };
  assert.match(pageLayout({ page: PAGE, ...giant }).refuse, /too small to read/);
});

const row = (n, y = 100) => Array.from({ length: n }, (_, i) => ({ x: 40 + i * 120, y, w: 100, h: 60 }));
const said = (n, first = 300, gap = 9) => Array.from({ length: n }, (_, i) => ({ start: first + i * gap, end: first + i * gap + 6 }));

test('the marker grows word by word, each stroke starting on its word', () => {
  const boxes = row(6);
  const segments = markSegments({ boxes, words: said(3), startFrame: 290, step: 5, stroke: 'under' });
  assert.deepEqual(segments.map((s) => s.at), [10, 19, 28]);
  assert.ok(segments.every((s) => s.frames >= 2 && s.frames <= 5));
  // three of his words over six printed words: two each, without a hole between the strokes
  assert.ok(Math.abs(segments[0].x - 40) < 12 && Math.abs(segments[2].x + segments[2].w - 740) < 12);
  assert.ok(segments[1].x <= segments[0].x + segments[0].w, 'strokes touch or overlap');
});

test('a marker stroke turns at the end of a line, and more words than boxes add nothing twice', () => {
  const two = [...row(3, 100), ...row(2, 200)];
  const one = markSegments({ boxes: two, words: said(1), startFrame: 290, step: 6, stroke: 'through' });
  assert.equal(one.length, 2);
  assert.equal(one[1].at, one[0].at + one[0].frames);
  assert.ok(one[0].y < one[1].y);
  const many = markSegments({ boxes: row(2), words: said(5), startFrame: 290, step: 5, stroke: 'under' });
  assert.equal(many.length, 2);
});

const word = (i, start) => ({ takeId: 't1', sceneId: 's1', index: i, start, end: start + 0.2 });
const WORDS_SAID = Array.from({ length: 40 }, (_, i) => word(i, 1 + i * 0.3));
const video = { frames: 450, cuts: [], zooms: [] };
const use = (id, effect, first, last, extra = {}, params = {}) => ({ id, effect, v: 1, anchor: { takeId: 't1', sceneId: 's1', firstWord: first, lastWord: last }, params, ...extra });
const onPage = use('p', 'page', 10, 17, ON_PAGE);

test('a page close-up with a marker is one part: the page picture by name, the strokes on the words where they now lie', () => {
  const marked = use('m', 'marker', 11, 14, { page: ON_PAGE.page, box: { words: ON_PAGE.box.words.slice(9, 15) } });
  const { parts, notes } = planFootage({ clip: video, words: WORDS_SAID, effects: [marked, onPage], colours: { red: '#AA0000', navy: 'blue' } });
  assert.deepEqual(notes, []);
  const [part] = parts;
  assert.equal(parts.length, 1);
  assert.deepEqual(part.inputs.page, { role: 'page', ref: 'report', box: ON_PAGE.box.passage });
  assert.equal(part.scene.page.frames, part.frames);
  const [mark] = part.scene.marks;
  assert.deepEqual([mark.on, mark.colour], ['page', '#AA0000']);
  assert.equal(mark.segments[0].at, WORDS_SAID[11].start * 30 - part.startFrame, 'on the frame of his word');
  const { sheet } = part.scene.page;
  assert.ok(mark.segments.every((s) => s.x >= 0 && s.x + s.w <= sheet.w && s.y + s.h <= sheet.h), 'on the paper');
});

test('a page is a change of picture: a zoom stops at it and a whip can land on it', () => {
  const zoom = use('z', 'zoom', 4, 4);
  const whip = use('w', 'whip', 10, 10);
  const { parts, notes } = planFootage({ clip: video, words: WORDS_SAID, effects: [zoom, whip, onPage] });
  assert.deepEqual(notes.filter((n) => !n.drawn), []);
  const page = parts.find((p) => p.scene.page);
  const [zoomed, joined] = [parts.find((p) => p.scene.camera.length), parts.find((p) => p.hook === 'over')];
  assert.ok(zoomed.startFrame + zoomed.frames <= page.startFrame, 'the zoom is back before the page');
  assert.equal(joined.inputs.b.first, page.startFrame, 'the whip lands on the page');
  const covered = planFootage({ clip: video, words: WORDS_SAID, effects: [onPage, use('z', 'zoom', 12, 12)] });
  assert.equal(covered.notes.find((n) => n.id === 'z').message, 'The page close-up covers the picture here.');
});

test('a marker says what it misses', () => {
  const lone = use('m', 'marker', 11, 14, { page: ON_PAGE.page, box: ON_PAGE.box });
  const say = (effects, clip = video) => planFootage({ clip, words: WORDS_SAID, effects }).notes.find((n) => n.id === 'm')?.message;
  assert.match(say([lone]), /add the Page close-up/);
  assert.match(say([onPage, { ...lone, box: { words: [{ x: 10, y: 10, w: 50, h: 36 }] } }]), /not in the passage/);
  const onFace = { ...video, him: { boxes: [{ x: 200, y: 500, w: 600, h: 500 }] } };
  assert.match(say([use('m', 'marker', 11, 14, ON_SCREEN)], onFace), /face, hands or mic/);
  assert.match(say([use('m', 'marker', 11, 14, ON_SCREEN)], { ...video, zones: [{ name: 'captions', x: 0, y: 450, w: 1080, h: 200 }] }), /caption/i);
  assert.match(say([use('m', 'marker', 11, 14)]), /Pick the words/);
  assert.match(planFootage({ clip: video, words: WORDS_SAID, effects: [use('p', 'page', 10, 17)] }).notes[0].message, /Pick a page/);
});

// The app's lower captions end 470 px above the bottom and are at most two lines of 76 px: their top is near y 1235.
test('the slip stays inside the picture and above the captions, small or tall, at every turn and the largest push', () => {
  const tall = passageOf([[7, 200], [7, 200], [7, 200], [7, 200]]);
  const heights = [];
  for (const box of [ON_PAGE.box, tall]) {
    for (let id = 0; id < 12; id += 1) {
      const [part] = planFootage({ clip: video, words: WORDS_SAID, effects: [use(`p${id}`, 'page', 10, 17, { page: ON_PAGE.page, box }, { tilt: 1, push: 1 })] }).parts;
      const { sheet, at, frames } = part.scene.page;
      heights.push(sheet.h);
      for (const k of [at, at + frames - 1]) {
        const { pose } = pageAt(part.scene.page, k);
        for (const [x, y] of [[0, 0], [sheet.w, 0], [0, sheet.h], [sheet.w, sheet.h]].map((c) => onScreen(sheet, pose, c))) {
          assert.ok(x > 6 && x < 1074 && y > 200 && y < 1200, `corner at ${x.toFixed(0)}, ${y.toFixed(0)}`);
        }
      }
    }
  }
  assert.ok(Math.max(...heights) > 700, 'a tall slip was among them');
});

// found in review: each case failed before its fix
const box = (x, y, w, h) => ({ x, y, w, h });
const covers = (made, words) => words.every((w, i) => made.tiles.some((t) => inside(w, t.from)) || assert.fail(`word ${i} is not cut out whole`));

test('lines kept as printed are cut out where they stand, with a paragraph gap inside the passage', () => {
  const words = [box(100, 100, 60, 20), box(100, 130, 60, 20), box(100, 200, 60, 20), box(100, 230, 60, 20)];
  const made = pageLayout({ page: PAGE, passage: box(100, 100, 140, 150), words });
  assert.equal(made.reflowed, false);
  covers(made, words);
});

test('a heading taller than the text under it is cut out whole', () => {
  const heading = [box(260, 900, 300, 56), box(580, 900, 300, 56)];
  const text = [0, 1, 2].flatMap((row) => Array.from({ length: 8 }, (_, i) => box(260 + i * 140, 990 + row * 40, 128, 26)));
  const words = [...heading, ...text];
  const made = pageLayout({ page: PAGE, passage: box(260, 900, 1108, 196), words });
  covers(made, words);
  const laid = made.words;
  assert.ok(laid.every((a, i) => laid.every((b, j) => i === j || a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y)), 'no word lies on another');
});

test('bad boxes and missing colours give a sentence or a default, never a crash', () => {
  const say = (name, extra) => planFootage({ clip: video, words: WORDS_SAID, effects: [use('x', name, 10, 17, extra)], colours: null });
  for (const words of [null, [null], [{}], [box(1, 1, 0, 5)], 'all']) {
    assert.match(say('page', { page: ON_PAGE.page, box: { passage: ON_PAGE.box.passage, words } }).notes[0].message, /Pick a passage/);
    assert.match(say('marker', { box: { words } }).notes[0].message, /Pick the words/);
  }
  assert.equal(say('marker', ON_SCREEN).parts[0].scene.marks[0].colour, '#C0342B');
  assert.match(say('marker', { box: { words: Array.from({ length: 29 }, () => box(200, 500, 20, 40)) } }).notes[0].message, /at most 28/);
});

test('every stroke has at least a frame, also a tiny piece on the next line', () => {
  const boxes = [box(0, 0, 300, 60), box(310, 0, 300, 60), box(0, 80, 30, 60)];
  const made = markSegments({ boxes, words: said(1), startFrame: 290, step: 7, stroke: 'under' });
  assert.ok(made.every((s) => s.frames >= 1), JSON.stringify(made.map((s) => s.frames)));
});

test('a marker that starts before its page is drawn on it', () => {
  const marked = use('m', 'marker', 6, 14, { page: ON_PAGE.page, box: { words: ON_PAGE.box.words.slice(9, 15) } });
  const { parts, notes } = planFootage({ clip: video, words: WORDS_SAID, effects: [onPage, marked] });
  assert.deepEqual(notes.filter((n) => !n.drawn), []);
  assert.ok(parts[0].scene.marks);
});

test('a marker on the picture is not a flash of a few frames', () => {
  const cut = Math.round(WORDS_SAID[11].start * 30) + 3;
  const { notes } = planFootage({ clip: { ...video, cuts: [cut] }, words: WORDS_SAID, effects: [use('m', 'marker', 11, 12, ON_SCREEN)] });
  assert.match(notes[0].message, /changes too soon/);
});

test('a very tall page: only the part of it around the passage lies behind', () => {
  const page = { width: 390, height: 8000 };
  const tall = passageOf([[3, 90], [3, 90]], { x: 30, y: 5000, h: 18, pitch: 27, gap: 6 });
  const [part] = planFootage({ clip: video, words: WORDS_SAID, effects: [use('p', 'page', 10, 17, { page: { ref: 'long', ...page }, box: tall })] }).parts;
  const { backSize, window } = pageAt(part.scene.page, 0);
  assert.ok(backSize.h <= 2600 && backSize.w <= 1240, `${backSize.w} x ${backSize.h}`);
  assert.ok(window.y <= 5000 && window.y + window.h >= 5050 && window.y + window.h <= 8000);
});

test('a passage at the very top of the page does not leave the upper desk bare', () => {
  const box = passageOf([[9, 130], [8, 130]], { y: 56 });
  const [part] = planFootage({ clip: video, words: WORDS_SAID, effects: [use('p', 'page', 10, 17, { page: ON_PAGE.page, box })] }).parts;
  const { backSize, backPose } = pageAt(part.scene.page, 0);
  assert.ok(backPose.y - backSize.h / 2 <= 221 && backPose.y + backSize.h / 2 >= 1419, `${backPose.y} +/- ${backSize.h / 2}`);
});

/** Where the four corners of the page behind are on screen, on frame k of the part. */
const behindCorners = (page, k) => {
  const { backSize, backPose } = pageAt(page, k);
  return [[0, 0], [backSize.w, 0], [0, backSize.h], [backSize.w, backSize.h]].map((c) => onScreen(backSize, backPose, c)[1]);
};

test('a page with rows enough runs past the top and the bottom of the frame on every frame, wherever the passage is', () => {
  const size = { width: 390, height: 2400 };
  for (const y of [56, 1100, 2250]) {
    const tall = passageOf([[3, 90], [3, 90]], { x: 30, y, h: 18, pitch: 27, gap: 6 });
    const [part] = planFootage({ clip: video, words: WORDS_SAID, effects: [use('p', 'page', 10, 17, { page: { ref: 'long', ...size }, box: tall }, { tilt: 1, push: 1 })] }).parts;
    for (const k of [0, Math.floor(part.scene.page.frames / 2), part.scene.page.frames - 1]) {
      const [a, b, c, d] = behindCorners(part.scene.page, k);
      assert.ok(a < 0 && b < 0 && c > 1920 && d > 1920, `passage at ${y}, frame ${k}: ${[a, b, c, d].map(Math.round)}`);
    }
  }
});

test('the close-up comes closer by three to four percent over its whole hold, evenly', () => {
  const [part] = planFootage({ clip: video, words: WORDS_SAID, effects: [onPage] }).parts;
  const { page } = part.scene;
  const zoom = (k) => pageAt(page, page.at + k).pose.zoom;
  const total = zoom(page.frames - 1) - 1;
  assert.ok(total >= 0.03 && total <= 0.042, `${total}`);
  const steps = Array.from({ length: page.frames - 1 }, (_, k) => zoom(k + 1) - zoom(k));
  assert.ok(Math.max(...steps) - Math.min(...steps) < 1e-9, 'the same step on every frame, none bigger at the end');
});

const long = [{ x: 60, y: 500, w: 260, h: 50 }, { x: 332, y: 500, w: 250, h: 50 }, { x: 594, y: 500, w: 260, h: 50 }];
const strokeFrames = (segments) => segments.reduce((sum, s) => sum + s.frames, 0);

test('a stroke takes as long as a hand needs for its length, not as long as the word is said', () => {
  const quickWord = [{ start: 300, end: 303 }];
  const steady = markSegments({ boxes: long, words: quickWord, startFrame: 290, step: 18, stroke: 'under' });
  assert.ok(strokeFrames(steady) >= 14 && strokeFrames(steady) <= 18, `${strokeFrames(steady)}`);
  const short = markSegments({ boxes: long.slice(0, 1), words: quickWord, startFrame: 290, step: 18, stroke: 'under' });
  assert.ok(strokeFrames(short) >= 6 && strokeFrames(short) <= 10, `${strokeFrames(short)}`);
  const quick = markSegments({ boxes: long, words: quickWord, startFrame: 290, step: 9, stroke: 'under' });
  assert.ok(strokeFrames(quick) <= 9 && strokeFrames(quick) >= 6, `${strokeFrames(quick)}`);
});

test('a word said before the stroke under the last one is done waits for the hand', () => {
  const words = [{ start: 300, end: 304 }, { start: 305, end: 309 }];
  const [first, second] = markSegments({ boxes: long.slice(0, 2), words, startFrame: 290, step: 18, stroke: 'under' });
  assert.equal(first.at, 10);
  assert.ok(first.at + first.frames > 15, 'the case: still drawing when the second word starts');
  assert.equal(second.at, first.at + first.frames);
});

test('a stroke on the last word of the page is finished before the page goes', () => {
  const marked = use('m', 'marker', 17, 17, { page: ON_PAGE.page, box: { words: ON_PAGE.box.words.slice(0, 9) } });
  const { parts } = planFootage({ clip: video, words: WORDS_SAID, effects: [onPage, marked] });
  const [part] = parts;
  const segments = part.scene.marks[0].segments;
  const last = segments.at(-1);
  assert.ok(last.at + last.frames <= part.frames, `drawn until ${last.at + last.frames}, the page goes at ${part.frames}`);
  assert.ok(segments.every((s) => s.frames >= 1));
});

test('the hand starts slowly and ends quickly, and the stroke is on the paper on its first frame', () => {
  const segments = markSegments({ boxes: long, words: [{ start: 300, end: 303 }], startFrame: 290, step: 18, stroke: 'under' });
  const [s] = segments;
  const marks = [{ colour: '#C0342B', stroke: 'under', segments }];
  const width = (i) => strokesAt(marks, s.at + i).rects[2];
  assert.ok(width(0) > 0);
  assert.ok(width(Math.floor(s.frames / 2) - 1) < s.w * 0.42, 'under half way at half time');
  assert.ok(width(s.frames - 1) - width(s.frames - 2) > 3 * (width(1) - width(0)));
  assert.ok(Math.abs(width(s.frames - 1) - s.w) < 0.01);
});

test('a pop-up over the close-up keeps the words clear: the slip moves down, or the close-up says why not', () => {
  const small = use('p', 'page', 10, 17, { page: ON_PAGE.page, box: passageOf([[5, 130]]) });
  const free = planFootage({ clip: video, words: WORDS_SAID, effects: [small] }).parts[0].scene.page;
  const top = free.pose.y - free.sheet.h / 2 + PAGE_RULES.padding;
  const under = (bottom) => ({ ...video, zones: [{ name: 'popups', x: 0, y: 0, w: 1080, h: bottom, startFrame: 0, frames: 450 }] });
  const moved = planFootage({ clip: under(top + 60), words: WORDS_SAID, effects: [small] }).parts[0].scene.page;
  assert.ok(moved.pose.y - moved.sheet.h / 2 + PAGE_RULES.padding >= top + 60, `the words start at ${moved.pose.y - moved.sheet.h / 2}`);
  const refused = planFootage({ clip: under(1100), words: WORDS_SAID, effects: [small] });
  assert.equal(refused.parts.length, 0);
  assert.match(refused.notes[0].message, /pop-up would cover the words/);
});

test('a mark on the picture never starts before the shot it belongs to', () => {
  for (const name of ['marker', 'circle']) {
    const made = planFootage({ clip: clip({ cuts: [90] }), words: WORDS, effects: [{ id: 'fx1', effect: name, v: 1, anchor: anchor(10, 11), params: {}, ...ON_SCREEN }] });
    assert.deepEqual([made.parts[0].startFrame, made.notes], [90, []], name);
  }
});

// ---- a mark said late on a page: the page waits for it, or the mark is left out with a sentence ----

const shortPage = use('p', 'page', 10, 11, ON_PAGE);
const lateMark = (effect) => use('m', effect, 16, 16, { page: ON_PAGE.page, box: { words: ON_PAGE.box.words.slice(9, 11) } });
const saidAt = (i) => Math.round(WORDS_SAID[i].start * 30);

for (const [effect, draw] of [['circle', 14], ['marker', 18]]) {
  test(`a ${effect} on a word said late in a page close-up: the page stays until it is drawn and read`, () => {
    const alone = planFootage({ clip: video, words: WORDS_SAID, effects: [shortPage] }).parts[0];
    assert.ok(alone.startFrame + alone.frames < saidAt(16) + draw, 'the page alone would leave too soon');
    const { parts, notes } = planFootage({ clip: video, words: WORDS_SAID, effects: [shortPage, lateMark(effect)] });
    assert.deepEqual(notes, []);
    const [part] = parts;
    assert.ok(part.startFrame + part.frames >= saidAt(16) + draw + 12, `page ends at ${part.startFrame + part.frames}`);
    assert.equal(part.scene.marks.length, 1);
    assert.equal(part.scene.page.frames, part.frames);
  });

  test(`a ${effect} said too late for any page is left out with a sentence, and the page stays as it was`, () => {
    const short = { ...video, frames: saidAt(16) + 6 };
    const alone = planFootage({ clip: short, words: WORDS_SAID, effects: [shortPage] }).parts[0];
    const { parts, notes } = planFootage({ clip: short, words: WORDS_SAID, effects: [shortPage, lateMark(effect)] });
    assert.deepEqual([parts.length, parts[0].frames, parts[0].scene.marks], [1, alone.frames, undefined]);
    assert.deepEqual(notes.map((n) => [n.id, n.drawn]), [['m', false]]);
    assert.match(notes[0].message, /said too late/);
  });
}

test('the four printed effects can bring a page of their own; left out, they read as before', () => {
  const from = { assetId: 'ast_abc123', text: 'a'.repeat(200) };
  for (const effect of ['page', 'wallpage', 'marker', 'circle']) {
    assert.deepEqual(readEffect({ effect, v: 1, params: { from } }).params?.from, from, effect);
    assert.equal('from' in readEffect({ effect, v: 1 }).params, false, `${effect}: a new one has none`);
    const bad = [{ assetId: 'ast_abc' }, { assetId: 'ast_abc', text: '' }, { assetId: 'ast_abc', text: '   ' }, { assetId: 'ast_abc', text: 'a'.repeat(201) },
      { assetId: '../x', text: 'a' }, { assetId: 'ast_abc', text: 'a', more: 1 }, 'ast_abc', null];
    for (const value of bad) assert.ok(readEffect({ effect, v: 1, params: { from: value } }).refuse, `${effect} ${JSON.stringify(value)}`);
  }
  assert.ok(effectParamsSchema.safeParse({ from }).success, 'it fits what a package may hold');
  assert.ok(readEffect({ effect: 'zoom', v: 1, params: { from } }).refuse, 'no other effect has a page');
});
