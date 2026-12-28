// The second hearing of what a transcript has no words for (src/edit/heard-again.js): what is cut out and heard alone, and
// where its words go. Made-up words and levels.
import test from 'node:test';
import assert from 'node:assert/strict';
import { partsToHear, withHeardAgain, withUnheard } from '../src/edit/heard-again.js';
import { UNHEARD_TEXT, isUnheardLine } from '../src/edit/unheard.js';
import { sentenceText } from '../src/edit/transcript-sentences.js';

const word = (text, start, end, more = {}) => ({ text, start, end, ...more });
const pairs = (...words) => words.map((w) => ({ w, al: null }));
const texts = (row) => row.map((p) => p.w.text).join(' ');
const inOrder = (row) => row.every((p, i) => p.w.end > p.w.start && (i === 0 || p.w.start >= row[i - 1].w.end));
/** His voice from the first to the last second, then the quiet room for a while. */
const voice = (seconds) => new Float32Array(seconds * 125).fill(-20).fill(-70, seconds * 100);

const cut = (parts) => parts.map((p) => [p.from, p.to].map((x) => Math.round(x * 10) / 10));

test('a stretch is heard with 0.3 s on each side; one that a word was stretched over with the whole of that word', () => {
  const alone = voice(20).map((x, i) => (i > 160 && i < 580 ? x : -70));
  assert.deepEqual(cut(partsToHear([word('phir', 1, 1.4), word('wapas', 6, 6.5)], [{ from: 1.61, to: 5.8 }], alone)), [[1.3, 6.1]]);
  assert.deepEqual(cut(partsToHear([word('editing', 45, 45.94), word('hai', 45.94, 59.84), word('phir', 59.84, 60.2)], [{ from: 46.86, to: 58.96 }], voice(80))), [[45.6, 60.1]]);
});

test('a cut never goes through what he says: it runs on to his next pause, but not past a word that is there', () => {
  const lv = voice(20).map((x, i) => (i > 370 && i < 500 ? -70 : x));
  assert.deepEqual(cut(partsToHear([word('to', 0.6, 1), word('nahi', 1, 3), word('phir', 5, 5.4)], [{ from: 1.5, to: 2.5 }], lv)), [[0.7, 4]], 'his voice goes on until 3.7 behind the word');
  assert.deepEqual(cut(partsToHear([word('to', 0.6, 1), word('phir', 3.2, 3.6)], [{ from: 1.2, to: 3 }], lv)), [[0.7, 3.5]]);
});

test('stretches whose cuts meet are heard as one; nothing is cut before the start or after the end of the take', () => {
  assert.deepEqual(cut(partsToHear([word('na', 3, 3.2)], [{ from: 0.1, to: 2.8 }, { from: 3.3, to: 9.9 }], voice(8))), [[0, 10]]);
  assert.equal(partsToHear([], [{ from: 2, to: 3 }, { from: 8, to: 9 }], voice(20).map((x, i) => (i > 300 && i < 800 ? -70 : x))).length, 2);
});

test('the words of a hole go to their place; a word stretched over it gives way to what was heard there', () => {
  const first = pairs(word('photo', 1, 1.5), word('hai', 1.5, 9.5), word('phir', 9.5, 9.9));
  const found = [word('hai', 1.52, 1.8), word('kal', 2, 2.3), word('maine', 2.3, 2.7), word('dekha', 9, 9.4), word('phi', 9.6, 9.8)];
  const row = withHeardAgain(first, [{ from: 1.2, to: 9.8 }], found, voice(12));
  assert.equal(texts(row), 'photo hai kal maine dekha phir');
  assert.deepEqual(row[1].w, found[0], 'the same word, now with its own time');
  assert.ok(inOrder(row));
});

test('a stretched word the second hearing does not have keeps the end that has his sound', () => {
  const first = pairs(word('hai', 1.5, 9.5, { doubt: true }), word('phir', 9.5, 9.9));
  const found = [word('kal', 3, 3.3), word('dekha', 5, 5.4)];
  const part = [{ from: 1.2, to: 9.8 }];
  const atStart = withHeardAgain(first, part, found, voice(12));
  assert.equal(texts(atStart), 'hai kal dekha phir');
  assert.deepEqual([atStart[0].w.start, atStart[0].w.end.toFixed(2), atStart[0].w.doubt], [1.5, '1.82', true]);
  const quietStart = voice(12).map((x, i) => (i < 250 ? -70 : x));
  const atEnd = withHeardAgain(first, part, found, quietStart);
  assert.equal(texts(atEnd), 'kal dekha hai phir');
  // Another word was heard on both of its ends: the same sound is not written twice.
  assert.equal(texts(withHeardAgain(first, part, [word('hain', 1.5, 1.8), word('kal', 3, 3.3), word('hain', 9.2, 9.5)], voice(12))), 'hain kal hain phir');
});

test('nothing is put over a word that is there, and what the edges repeat of it is dropped', () => {
  const first = pairs(word('karo', 1, 1.4), word('wapas', 4, 4.5));
  const part = [{ from: 1.25, to: 4.15 }];
  assert.equal(texts(withHeardAgain(first, part, [word('karo', 1.25, 1.6), word('ek', 1.8, 2), word('wapas', 3.9, 4.15)], voice(6))), 'karo ek wapas');
  assert.equal(texts(withHeardAgain(first, part, [word('aro', 1.25, 1.6), word('ek', 1.8, 2), word('wa', 3.95, 4.15)], voice(6))), 'karo ek wapas', 'half of a neighbour is no word');
  assert.equal(texts(withHeardAgain(first, part, [word('phir', 1.1, 1.35), word('ek', 1.8, 2)], voice(6))), 'karo ek wapas', 'its middle lies in a word that is there');
  // He said the word again: it starts after the first one, so it stays.
  const twice = withHeardAgain(first, part, [word('karo', 1.55, 1.9), word('ek', 2, 2.2)], voice(6));
  assert.equal(texts(twice), 'karo karo ek wapas');
  // A little overlap is only an inexact time.
  const close = withHeardAgain(first, part, [word('ek', 1.35, 1.7), word('do', 3.6, 4.05)], voice(6));
  assert.equal(texts(close), 'karo ek do wapas');
  assert.ok(inOrder(close));
});

test('nothing heard in a part changes nothing, and a word heard elsewhere is not taken', () => {
  const first = pairs(word('hai', 1.5, 9.5), word('phir', 9.5, 9.9));
  assert.equal(withHeardAgain(first, [{ from: 1.2, to: 9.8 }], [], voice(12)), first);
  assert.deepEqual(withHeardAgain(first, [{ from: 1.2, to: 9.8 }], [word('kal', 11, 11.4)], voice(12)), first);
});

test('words outside the part stay exactly as they were, even when two of them overlap a little (Kaggle writes such times)', () => {
  const first = pairs(word('kal', 0.2, 0.62), word('maine', 0.6, 1), word('hai', 1, 9), word('phir', 9, 9.45), word('aao', 9.4, 9.8));
  const row = withHeardAgain(first, [{ from: 0.7, to: 9.3 }], [word('dekha', 4, 4.4)], voice(10));
  assert.deepEqual([row[0], row[1], row.at(-2), row.at(-1)], [first[0], first[1], first[3], first[4]]);
  assert.equal(texts(row), 'kal maine hai dekha phir aao');
});

test('the times measured from the sound stay with their words: a new word has none, a word that shrank only one inside its new place', () => {
  const first = [{ w: word('photo', 1, 1.5), al: { s: 1.02, e: 1.44 } }, { w: word('hai', 1.5, 9.5), al: { s: 1.55, e: 1.75 } }, { w: word('phir', 9.5, 9.9), al: null }];
  const part = [{ from: 1.2, to: 9.8 }];
  const row = withHeardAgain(first, part, [word('kal', 3, 3.3)], voice(12));
  assert.deepEqual(row.map((p) => [p.w.text, p.al]), [['photo', { s: 1.02, e: 1.44 }], ['hai', { s: 1.55, e: 1.75 }], ['kal', null], ['phir', null]]);
  const far = withHeardAgain([{ w: word('hai', 1.5, 9.5), al: { s: 7, e: 7.3 } }], part, [word('kal', 3, 3.3)], voice(12));
  assert.deepEqual(far[0].al, null);
});

test('what nobody understood stands in the words as an entry of its own, from 1.0 s on; a word stretched over it keeps its own sound', () => {
  const first = [{ w: word('photo', 1, 1.5), al: { s: 1.02, e: 1.4 } }, ...pairs(word('hai', 1.5, 9.5), word('phir', 9.5, 9.9))];
  const row = withUnheard(first, [{ from: 1.97, to: 9.03 }], voice(12));
  assert.equal(texts(row), 'photo hai (not understood) phir');
  assert.deepEqual(row[2].w, { text: UNHEARD_TEXT, start: 1.97, end: 9.03, unheard: true });
  assert.deepEqual([row[1].w.start, row[1].w.end.toFixed(2)], [1.5, '1.82']);
  assert.deepEqual(row.map((p) => p.al), [{ s: 1.02, e: 1.4 }, null, null, null]);
  assert.ok(inOrder(row));
  assert.equal(texts(withUnheard(first, [{ from: 1.97, to: 9.03 }], voice(12).map((x, i) => (i < 197 ? -70 : x)))), 'photo (not understood) hai phir', 'his sound is at the end of the word');
  assert.equal(texts(withUnheard(first, [{ from: 1.97, to: 9.03 }], voice(12).fill(-70, 0, 197).fill(-70, 903))), 'photo hai (not understood) phir', 'a word is never lost, even with no sound at its ends');
  assert.equal(withUnheard(first, [{ from: 1.97, to: 2.96 }], voice(12)), first, 'shorter than 1.0 s: the number says it, no line');
});

test('marked twice it has one entry: the old ones give way to the new', () => {
  const levels = voice(20);
  const row = pairs(word('kal', 1, 1.4), word('phir', 18, 18.4));
  const once = withUnheard(row, [{ from: 2, to: 17 }], levels);
  assert.deepEqual(withUnheard(once, [{ from: 2, to: 17 }], levels), once);
});

test('the line of the script made of an entry is known by its words', () => {
  assert.equal(isUnheardLine(sentenceText([{ text: UNHEARD_TEXT }], 0, 0)), true);
  assert.equal(isUnheardLine('It was not understood.'), false);
});
