// The opening title and the title of a cover break into even lines: never one short word alone on the last one.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultSettings } from './helpers.js';
import { evenLines, measure, wrapText } from '../src/media/fonts.js';
import { coverSvg, hookBoxSvg, hookRoom, hookRow } from '../src/media/slides.js';
import { JUMP_ZOOM } from '../src/media/split.js';
import { fitWords } from '../src/media/thumbnail.js';
import { HAIR_GAP } from '../public/v5/features/edit/place.rule.js';

const LINE = 'AI ne police ko jhoothi tips di';
/** The lines of text an SVG draws, by their height in it. */
const drawn = (svg) => {
  const rows = new Map();
  for (const [, attrs, words] of svg.matchAll(/<t(?:ext|span)([^>]*)>([^<]+)<\/t/g)) {
    const y = attrs.match(/ y="(\d+)/)?.[1];
    if (y) rows.set(y, [...(rows.get(y) ?? []), words.trim()]);
  }
  return [...rows.values()].map((words) => words.join(' '));
};

test('a title breaks where its lines come out most even, with the same words in the same order', () => {
  const at = { size: 66, weight: 800 };
  assert.deepEqual(wrapText(LINE, { ...at, maxWidth: 860 }).lines, ['AI ne police ko jhoothi tips', 'di'], 'as it broke before');
  assert.deepEqual(evenLines(['AI ne police ko jhoothi tips', 'di'], at), ['AI ne police ko', 'jhoothi tips di']);
  assert.deepEqual(evenLines(['Ek hi line'], at), ['Ek hi line']);
  const long = wrapText('Is naye tool ne mera poora din ka kaam sirf das minute mein kar diya', { ...at, maxWidth: 860 }).lines;
  const even = evenLines(long, at);
  const widths = (lines) => lines.map((l) => measure(l, 66, 800));
  assert.equal(even.join(' '), long.join(' '));
  assert.equal(even.length, long.length);
  assert.ok(Math.min(...widths(even)) > 0.6 * Math.max(...widths(even)), `no line much shorter than the others: ${even.join(' / ')}`);
});

test('the opening title in its white box, and the covers that carry it, break evenly', () => {
  assert.deepEqual(drawn(hookBoxSvg(LINE).svg), ['AI ne police ko', 'jhoothi tips di']);
  assert.equal(drawn(hookBoxSvg('Yeh dekho').svg).length, 1);
  const pkg = { topic: { series: 'A series' }, cover: { text: `${LINE}.` } };
  const lines = drawn(coverSvg(pkg, defaultSettings()).svg).filter((l) => LINE.includes(l.replace(/\.$/, '')));
  assert.equal(lines.join(' '), `${LINE}.`);
  assert.ok(lines.at(-1).split(' ').length > 1, `the last line of the plain cover has more than one word: ${lines.join(' / ')}`);
  for (const maxWidth of [700, 860, 936]) {
    const fit = fitWords(LINE.split(' ').map((w) => ({ w })), maxWidth, 600);
    const widths = fit.lines.map((l) => measure(l, fit.size, 800));
    assert.ok(fit.lines.length === 1 || Math.min(...widths) > 0.5 * Math.max(...widths), `a made cover, ${maxWidth} wide: ${fit.lines.join(' / ')}`);
  }
});

test('a title gets smaller to stay above his hair, down to letters of 44 px and not further', () => {
  const heights = [1000, 212, 180, 0].map((most) => hookBoxSvg(LINE, most));
  const size = ({ svg }) => Number(svg.match(/font-size="(\d+)"/)[1]);
  assert.deepEqual(heights.map(size), [66, 62, 60, 44], 'at 60 px it fits on one line');
  heights.slice(0, 3).forEach((box, i) => assert.ok(box.h <= [1000, 212, 180][i]));
  assert.ok(heights.every((box) => !box.overflow));
});

test('the title over his hair: where it always was while there is room, then higher, up to where the pop-ups begin, and only then smaller; in a punch-in his hair keeps as far from it as from a pop-up', () => {
  const settings = defaultSettings();
  const icons = settings.production.safeArea.top;
  const over = (hairAt, line = 'Is tool ne mera kaam das minute mein kar diya') => { // two lines at every size
    const picture = hookBoxSvg(line, hookRoom(settings, hairAt));
    const row = hookRow(settings, hairAt, picture.h);
    return { top: row + 14, bottom: row + picture.h - 14, letters: Number(picture.svg.match(/font-size="(\d+)"/)[1]) };
  };
  assert.deepEqual(over(724), { top: icons + 84, bottom: icons + 278, letters: 66 }, 'under the face of the low place nothing changes');
  assert.deepEqual(over(534), { top: 268, bottom: 462, letters: 66 }, 'higher first');
  assert.equal(over(526).letters, 66);
  assert.deepEqual([over(510).top, over(490).top, over(474).top].map((y) => Math.floor(y / 10)), [26, 26, 26], 'as high as the pop-ups, not into the icons');
  assert.ok(over(510).letters < 66 && over(490).letters < over(510).letters && over(474).letters === 44, 'then smaller');
  assert.equal(over(490, LINE).top, icons + 84, 'letters a little smaller that fit on one line need no more');
  for (const hair of [724, 534, 510, 490, 474]) {
    const face = hair + 351; // a head as large as in a take held at arm's length
    assert.ok(over(hair).bottom <= hair - Math.floor(JUMP_ZOOM * (face - hair)) - HAIR_GAP, `hair at ${hair}: ${over(hair).bottom}`);
  }
});
