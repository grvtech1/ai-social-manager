// The captions while his clip stands above him (src/media/over-captions.js): one line on the seam, divided at the word that is
// said when the picture comes or goes; no word is lost and no word moves in time. Pure.
import test from 'node:test';
import assert from 'node:assert/strict';
import { moveShifted } from '../src/edit/captions.js';
import { seamCues as underFiles } from '../src/media/over-captions.js';

const MARGIN = 900;
const chunksOf = (words) => Array.from({ length: Math.ceil(words.length / 3) }, (_, i) => words.slice(i * 3, i * 3 + 3));
const how = { chunksOf, fits: (text) => text.split(' ').length <= 3 };
/** All of them end at one row, as under one file. */
const seamCues = (cues, spans, rules) => underFiles(cues, spans.map(([from, to]) => [from, to, MARGIN]), rules);
/** A caption of words, half a second each, 0.4 s long, from `start` on; it stays up until `end`. */
const cue = (text, start, end, more = {}) => ({ start, end, text, wordTimes: text.split(' ').map((_, i) => ({ start: start + i / 2, end: start + i / 2 + 0.4 })), ...more });
const short = (cues) => cues.map((c) => [c.text, c.start, c.end, c.marginV ?? null]);
const face = { faceTop: 700, faceBottom: 1250, upperBandOccupied: false };

test('no such stretch: the very same list', () => {
  const cues = [cue('one two', 0, 1)];
  assert.equal(seamCues(cues, [], how), cues);
});

test('a caption outside stays exactly as it is; one inside goes on the seam and forgets where his face was', () => {
  const [before, inside] = [cue('one two three', 0, 1.5, face), cue('four five six', 2, 3.5, face)];
  const got = seamCues([before, inside], [[2, 4]], how);
  assert.equal(got[0], before);
  assert.deepEqual(got[1], { start: 2, end: 3.5, text: 'four five six', wordTimes: inside.wordTimes, marginV: MARGIN });
});

test('the picture comes in the middle of a caption: divided at that word, the part before keeps its place', () => {
  const whole = cue('one two three four', 0, 2, face);
  const got = seamCues([whole], [[1, 2]], how);
  assert.deepEqual(short(got), [['one two', 0, 1, null], ['three four', 1, 2, MARGIN]]);
  assert.equal(got[0].faceTop, 700);
  assert.deepEqual(got.flatMap((c) => c.wordTimes), whole.wordTimes);
});

test('the picture goes in the middle of a caption, and one caption can hold both its edges', () => {
  assert.deepEqual(short(seamCues([cue('one two three four', 0, 2)], [[-1, 1]], how)), [['one two', 0, 1, MARGIN], ['three four', 1, 2, null]]);
  assert.deepEqual(short(seamCues([cue('a b c d e f', 0, 3)], [[1, 2]], how)), [['a b', 0, 1, null], ['c d', 1, 2, MARGIN], ['e f', 2, 3, null]]);
});

test('two lines low on the full picture become one line after the other on the seam', () => {
  assert.deepEqual(short(seamCues([cue('a b c d e f', 0, 3)], [[0, 3]], how)), [['a b c', 0, 1.5, MARGIN], ['d e f', 1.5, 3, MARGIN]]);
});

test('a word left alone on the seam for a moment joins the caption after it', () => {
  const got = seamCues([cue('one two three', 0, 1.5), cue('four five', 1.5, 2.5)], [[1, 2.5]], how);
  assert.deepEqual(short(got), [['one two', 0, 1, null], ['three four five', 1, 2.5, MARGIN]]);
});

test('a caption that only stays up into the picture ends when the picture comes', () => {
  assert.deepEqual(short(seamCues([cue('one two', 0, 1.4)], [[1, 3]], how)), [['one two', 0, 1, null]]);
});

test('a caption he wrote by hand has no word times: its time is shared out, and it is divided the same way', () => {
  const got = seamCues([{ start: 0, end: 2, text: 'aaa bbb ccc ddd' }], [[1, 2]], how);
  assert.deepEqual(short(got), [['aaa bbb', 0, 1, null], ['ccc ddd', 1, 2, MARGIN]]);
  assert.equal('wordTimes' in got[1], false);
});

test('two such stretches close together: each has its own captions', () => {
  assert.deepEqual(short(seamCues([cue('a b c d', 0, 2)], [[0, 1], [1, 2]], how)), [['a b', 0, 1, MARGIN], ['c d', 1, 2, MARGIN]]);
});

test('a sentence whose caption he moved, under or beside such a stretch: no word is lost, no two at once, each can be seen', () => {
  const said = ['one two three four', 'five six seven eight', 'nine ten eleven twelve'];
  for (const shift of [-5, -2, 2, 5]) for (const moved of [0, 1, 2]) for (const span of [[2, 4], [2, 3.9], [1.7, 4.05], [0, 2], [3.97, 6]]) {
    const cues = moveShifted(said.map((text, i) => ({ ...cue(text, 2 * i, 2 * i + 2), ...(i === moved ? { shift } : {}) })));
    const got = seamCues(cues, [span], how);
    const at = `the ${moved + 1}. caption moved by ${shift / 10} s, the clip from ${span[0]} to ${span[1]} s: ${JSON.stringify(short(got))}`;
    assert.equal(got.map((c) => c.text).join(' '), said.join(' '), at);
    assert.ok(got.every((c) => c.end - c.start >= 0.099), at);
    assert.ok(got.every((c, i) => !i || c.start >= got[i - 1].end - 0.001), at);
    assert.ok(got.every((c) => (c.marginV === MARGIN) === (c.start >= span[0] - 0.001 && c.start < span[1] - 0.001)), at);
    assert.ok(got.every((c) => c.wordTimes.length === c.text.split(' ').length && c.wordTimes.every((w) => w.end >= w.start)), at);
  }
});

test('a caption that stands later than its words are said: each part of it ends after it begins', () => {
  const at = (list) => list.map(([start, end]) => ({ start, end }));
  const later = { start: 1.793, end: 2.733, text: 'one two three four', wordTimes: at([[1.37, 1.74], [1.74, 2.11], [2.11, 2.24], [2.24, 2.31]]) };
  const long = { start: 2.542, end: 3.502, text: 'one two three four five', wordTimes: at([[2.07, 2.13], [2.13, 2.23], [2.23, 2.37], [2.37, 2.59], [2.59, 3.03]]) };
  for (const [cue, spans] of [[later, [[1.9, 3]]], [long, [[1.7, 2.667], [2.667, 3.667]]]]) {
    const got = seamCues([cue], spans.map((s) => [...s, MARGIN]), { ...how, chunksOf: (words) => [words.slice(0, 3), words.slice(3)].filter((line) => line.length) });
    assert.equal(got.map((c) => c.text).join(' '), cue.text);
    assert.ok(got.every((c, i) => c.end - c.start > 0.049 && (!i || c.start >= got[i - 1].end - 0.001)), JSON.stringify(short(got)));
  }
});

test('a caption of a moment that begins just after the picture has come stands with it, not before it', () => {
  for (const seconds of [0.05, 0.09, 0.15, 0.19]) for (const late of [0, 0.01, 0.04]) {
    const got = seamCues([cue('one two', 0, 1), cue('hm', 1 + late, 1 + late + seconds), cue('three four', 1.5, 2.5)], [[1, 3]], how);
    assert.deepEqual([false, true].map((on) => got.filter((c) => (c.marginV === MARGIN) === on).map((c) => c.text).join(' ')), ['one two', 'hm three four'], `${seconds} s, ${late} s after it`);
    assert.ok(got.every((c) => c.end - c.start >= 0.04), JSON.stringify(short(got)));
  }
});

test('two files of another shape end at another row, and so do their captions', () => {
  assert.deepEqual(short(underFiles([cue('a b c d', 0, 2)], [[0, 1, 900], [1, 2, 980]], how)), [['a b', 0, 1, 900], ['c d', 1, 2, 980]]);
});

test('while the file comes in and goes there is no caption; the words keep their times inside what is left', () => {
  const [got] = underFiles([cue('one two three', 0, 1.5)], [[0, 1.5, MARGIN, [0.2, 0.2]]], how);
  assert.deepEqual([got.start, got.end], [0.2, 1.3]);
  assert.deepEqual(got.wordTimes.map((w) => [w.start, w.end]), [[0.2, 0.4], [0.5, 0.9], [1, 1.3]]);
  const [brief] = underFiles([cue('one', 0, 0.15)], [[0, 3, MARGIN, [0.2, 0.2]]], how);
  assert.ok(brief.end - brief.start > 0.09, 'one that is over before that is still seen');
});
