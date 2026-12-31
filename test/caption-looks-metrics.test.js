// The letter widths of the moving caption looks (capfx/metrics.js): the table is the font's, the words come out as wide as libass draws them, and
// the captions are broken by the same measure as before. The ink of 60 Hinglish words was drawn once by libass (FFmpeg) and stored.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import opentype from 'opentype.js';
import { breakWidth, widthOf } from '../public/v5/features/edit/capfx/layout.js';
import { measure } from '../src/media/fonts.js';
import { FONT, TABLE, tableSource } from '../scripts/caption-metrics.mjs';

const INK = JSON.parse(fs.readFileSync('test/fixtures/caption-looks/ink-60.json', 'utf8'));
const bytes = fs.readFileSync(FONT);
const font = opentype.parse(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
const HEIGHT = font.tables.os2.usWinAscent + font.tables.os2.usWinDescent;

test('the stored width table is the one the font gives', () => {
  assert.equal(fs.readFileSync(TABLE, 'utf8'), tableSource(), 'run: node scripts/caption-metrics.mjs');
});

test('60 Hinglish words: our width is at most 3 px from the ink libass draws', () => {
  assert.ok(INK.words.length >= 60, `${INK.words.length} words`);
  const off = INK.words.map(({ word, left, width }) => {
    const chars = [...word];
    const [first, last] = [font.charToGlyph(chars[0]), font.charToGlyph(chars.at(-1))];
    // the ink starts at the first letter's side bearing and ends before the last one's
    const before = (first.getMetrics().xMin * INK.size) / HEIGHT;
    const after = ((last.advanceWidth - last.getMetrics().xMax) * INK.size) / HEIGHT;
    return { word, apart: Math.max(Math.abs(widthOf(word, INK.size) - before - after - width), Math.abs(before - left)) };
  });
  assert.deepEqual(off.filter((o) => o.apart > 3), []);
});

test('lines are broken by the measure the render breaks them in, to the last bit', () => {
  for (const text of ['AI ne police ko', '₹500 ka fine, 50% off!', 'Theek hai 🙂 kya?', 'Łódź “quote” …', 'x', '']) {
    for (const size of [24, 61, 76, 98]) assert.ok(Math.abs(breakWidth(text, size) - measure(text, size, 800)) < 1e-9, `${text} at ${size}`);
  }
});
