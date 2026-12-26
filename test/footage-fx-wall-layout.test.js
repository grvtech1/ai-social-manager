// Where a word or a page lies on his wall: behind him, readable, and off the captions and the app's buttons.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { depth, hidden, roughCutOut } from '../src/footage-fx/core/outline.js';
import { LETTERS, ON_WALL, laySheet, layWords } from '../src/footage-fx/core/wall-layout.js';
import { pageLayout } from '../src/footage-fx/core/page-layout.js';
import { HIM } from './footage-fx-behind.js';
import { ON_PAGE } from './footage-fx-helpers.js';

const head = (x, y, w, h) => [{ x, y, w, h }, { x: 0, y: y + h, w: 1080, h: 1920 - y - h }];
const ZONES = [{ name: 'captions', x: 0, y: 1230, w: 1080, h: 490 }, { name: 'buttons', x: 930, y: 700, w: 150, h: 1000 }];
const words = (text, more = {}) => layWords({ text, size: 270, place: 'auto', outline: HIM, zones: ZONES, ...more });
const top = (made) => Math.min(...made.letters.map((l) => l.y));
const middle = (made) => (Math.min(...made.letters.map((l) => l.x)) + Math.max(...made.letters.map((l) => l.x + l.w))) / 2;

function readable(made, outline = HIM) {
  for (const l of made.letters) {
    assert.ok(l.h >= LETTERS.least, `${l.ch} is ${l.h} px high`);
    assert.ok(hidden(outline, l) <= LETTERS.covered, `${l.ch} is ${Math.round(100 * hidden(outline, l))} % behind him`);
    assert.ok(l.x >= 0 && l.x + l.w <= 1080 && l.y >= 200 && l.y + l.h <= 1230, `${l.ch} at ${JSON.stringify(l)}`);
    for (const z of ZONES) assert.ok(!(l.x < z.x + z.w && z.x < l.x + l.w && l.y < z.y + z.h && z.y < l.y + l.h), `${l.ch} is in the ${z.name}`);
  }
}

test('outline: inside is him, above his head and beside his neck is the wall', () => {
  assert.ok(depth(HIM, 540, 800) > 200);
  assert.ok(depth(HIM, 540, 500) < 0, 'above his head');
  assert.ok(depth(HIM, 200, 700) < 0, 'beside his head');
  assert.ok(depth(HIM, 150, 1500) > 0, 'his shoulders');
  assert.equal(hidden(HIM, { x: 0, y: 0, w: 100, h: 100 }), 0);
  assert.equal(hidden(HIM, { x: 500, y: 760, w: 80, h: 80 }), 1);
});

test('outline: the rough cut-out is solid inside, soft at its edge and clear outside', () => {
  const made = roughCutOut(HIM, 270, 480);
  const at = (x, y) => made[Math.floor(y / 4) * 270 + Math.floor(x / 4)];
  assert.equal(made.length, 270 * 480);
  assert.equal(at(540, 800), 255);
  assert.equal(at(100, 400), 0);
  assert.ok(made.some((v) => v > 20 && v < 235), 'a soft edge');
});

test('a word is printed large, his head in front of its lower part, every letter at most a quarter behind him', () => {
  const made = words('FREE');
  assert.equal(made.refuse, undefined);
  assert.equal(made.letters.map((l) => l.ch).join(''), 'FREE');
  readable(made);
  assert.ok(made.letters.some((l) => hidden(HIM, l) > 0), 'he stands in front of it');
  assert.ok(made.size >= 200, `${made.size}`);
  assert.ok(Math.abs(middle(made) - 540) < 60);
});

test('a large head moves the word up or makes it smaller, and it stays readable', () => {
  const large = head(190, 430, 700, 800);
  const made = words('FREE', { outline: large });
  readable(made, large);
  const small = words('FREE');
  assert.ok(made.size < small.size || top(made) < top(small));
});

test('a head that fills the picture: refused with what to do', () => {
  const huge = head(20, 180, 1040, 1100);
  assert.equal(words('FREE', { outline: huge }).refuse, 'Your head covers too much of this word. Try a shorter word.');
});

test('two words stand on one line, or on two when one is too narrow', () => {
  const short = words('GO UP', { size: 200 });
  readable(short);
  assert.equal(new Set(short.letters.map((l) => l.y)).size, 1);
  assert.deepEqual([...new Set(short.letters.map((l) => l.word))], [0, 1]);
  const long = words('FASTER ANSWERS', { outline: head(315, 800, 450, 560) });
  assert.equal(long.refuse, undefined, long.refuse);
  readable(long, head(315, 800, 450, 560));
  assert.equal(new Set(long.letters.map((l) => l.y)).size, 2);
});

test('refusals: no word, more than two, not English letters, too long', () => {
  assert.equal(words('  ').refuse, 'Type the word to put on your wall.');
  assert.equal(words('ONE TWO THREE').refuse, 'Use at most 2 words on your wall.');
  assert.equal(words('नया').refuse, 'The wall prints English letters and numbers only.');
  assert.equal(words('EXTRAORDINARILY').refuse, 'This word is too long for your wall. Try a shorter word.');
});

test('place: left, right and high', () => {
  const low = head(315, 760, 450, 560);
  const at = (place) => words('GO', { outline: low, place, size: 200 });
  assert.ok(middle(at('left')) < 400);
  assert.ok(middle(at('right')) > 680);
  assert.ok(top(at('high')) <= 240);
  for (const place of ['left', 'right', 'high']) readable(at(place), low);
});

test('a zoom on the same words: the letters as the camera shows them stay in the picture and off the zones', () => {
  const view = [1 / 1.3, (1 - 1 / 1.3) / 2, (1 - 1 / 1.3) * 0.4];
  const made = words('FREE', { views: [[1, 0, 0], view] });
  assert.equal(made.refuse, undefined, made.refuse);
  for (const l of made.letters) {
    const x = (l.x - view[1] * 1080) / view[0];
    const y = (l.y - view[2] * 1920) / view[0];
    assert.ok(x >= 0 && x + l.w / view[0] <= 1080 && y >= 100, `${l.ch} at ${x}, ${y}`);
  }
});

const LAYOUT = pageLayout({ page: { width: 1800, height: 1800 }, passage: ON_PAGE.box.passage, words: ON_PAGE.box.words, rules: ON_WALL });
const sheetOf = (more = {}) => laySheet({ layout: LAYOUT, width: 780, place: 'auto', outline: HIM, zones: ZONES, ...more });
const onSheet = ({ sheet, scale }) => LAYOUT.words.map((b) => ({ x: sheet.x + b.x * scale, y: sheet.y + b.y * scale, w: b.w * scale, h: b.h * scale }));

test('a page: its words stand clear enough of his head to read, and the sheet runs on behind him', () => {
  const made = sheetOf();
  assert.equal(made.refuse, undefined, made.refuse);
  assert.ok(made.sheet.w <= 780);
  const boxes = onSheet(made);
  for (const b of boxes) {
    assert.ok(b.h >= 26, `words ${b.h} px high`);
    assert.ok(hidden(HIM, b) <= 0.12, 'every word reads');
    assert.ok(b.x >= made.sheet.x && b.x + b.w <= made.sheet.x + made.sheet.w);
  }
  assert.ok(boxes.reduce((sum, b) => sum + hidden(HIM, b), 0) / boxes.length <= 0.03);
  assert.ok(made.sheet.y + made.sheet.h > HIM[0].y + 40, 'part of the sheet is behind him');
});

test('a page behind a head that leaves no room is refused with what to do', () => {
  assert.equal(sheetOf({ outline: head(40, 190, 1000, 1100) }).refuse, 'Your head covers too much of this page. Mark a shorter passage.');
});
