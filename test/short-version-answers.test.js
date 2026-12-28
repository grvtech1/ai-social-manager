// A short version never keeps a question and loses its answer (src/edit/short-version.js): the two stay together or go together, and what opens the
// video does not go without a word. Thirty made-up sentences of ten seconds each, so every length here is a round one.
import test from 'node:test';
import assert from 'node:assert/strict';
import { firstEdit } from '../src/edit/first-edit.js';
import { shortVersion } from '../src/edit/short-version.js';
import { makeFirstEdit } from '../src/content/first-edit-make.js';
import { take } from './first-edit-helpers.js';

const WORDS = 20;
const SECONDS = 0.5; // of one word
const [CONSONANTS, VOWELS] = [[...'bdfgjklmnprstvz'], [...'aeiou']];
/** The n-th of many made-up words that no other one sounds like. */
const made = (n) => [n, Math.floor(n / 75), n * 7 + 3].map((x) => CONSONANTS[Math.floor(x / 5) % 15] + VOWELS[x % 5]).join('');

/** One take of `count` sentences of ten seconds, `said` in place of some of them ({ [place from 1]: their first words }). */
function talk(said, count = 30) {
  const words = Array.from({ length: count }, (_, line) => {
    const first = (said[line + 1] ?? '').split(' ').filter(Boolean);
    const mark = first.at(-1) === '?' ? '?' : '.';
    const texts = [...first.filter((w) => w !== '?'), ...Array.from({ length: WORDS }, (_w, i) => made(line * WORDS + i))].slice(0, WORDS);
    return texts.map((text, i) => ({ text: i === WORDS - 1 ? `${text}${mark}` : text, start: line * 10 + i * SECONDS, end: line * 10 + (i + 1) * SECONDS }));
  });
  return [{ id: 'a', words: words.flat() }];
}
const ASKS = 'Kyun';
const FIRST_ASKS = talk({ 1: ASKS });

/** The short version when the AI needs these places (from 1): { in: the places, seconds, opens }, or 'failed'. */
function short(takes, wanted, { seconds = 60, count = 30 } = {}) {
  const answer = Array.from({ length: count }, (_, i) => ({ use: true, reason: null, sameAs: null, short: wanted.includes(i + 1) }));
  const { lines, groups } = firstEdit({ takes, answer });
  assert.equal(lines.length, count, 'each sentence is a line');
  const got = shortVersion({ takes, lines, groups, answer, rate: { seconds, pause: 1, speed: 1 } });
  if (got.failed) return 'failed';
  const out = new Set(got.out.map((o) => o.at));
  return { in: lines.flatMap((l, i) => (l.state !== 'out' && !out.has(i) ? [i + 1] : [])), seconds: Math.round(got.seconds), opens: got.opens };
}
const FROM_FOUR = (n) => Array.from({ length: n }, (_, i) => i + 4);

test('there is room: the answer comes with the question, as before', () => {
  assert.deepEqual(short(FIRST_ASKS, [1, 4, 9, 14, 19, 30]), { in: [1, 2, 4, 9, 14, 19, 30], seconds: 70, opens: true });
});

test('no room for the answer of the question the video opens on: it stays all the same, and the version is a little longer', () => {
  assert.deepEqual(short(FIRST_ASKS, [1, 4, 9, 14, 19, 24, 30]), { in: [1, 2, 4, 9, 14, 19, 24, 30], seconds: 80, opens: true });
});

test('a version longer than a post may be never opens by itself, with a question or without one', () => {
  const nineteen = short(FIRST_ASKS, [1, ...FROM_FOUR(16), 30]);
  assert.deepEqual([nineteen.in.slice(0, 3), nineteen.seconds, nineteen.opens], [[1, 2, 4], 190, false]);
  const plain = short(talk({}), [1, ...FROM_FOUR(17), 30]);
  assert.deepEqual([plain.seconds, plain.opens], [190, false]);
  assert.equal(short(talk({}), [1, ...FROM_FOUR(16), 30]).opens, true, '180 seconds may be posted');
});

test('neither fits: there is no short version, never one that asks and does not answer', () => {
  assert.notEqual(short(FIRST_ASKS, [1, ...FROM_FOUR(17), 30]).opens, true, 'nineteen sentences, 190 seconds without the answer');
  assert.equal(short(FIRST_ASKS, [1, ...FROM_FOUR(18), 30]), 'failed', '210 of 300 seconds with the answer is hardly shorter');
  assert.equal(short(talk({ 1: ASKS }, 11), [1, 4, 5, 6, 7, 8, 11], { count: 11 }), 'failed');
});

test('a question later in the video goes with its answer when there is no room for both', () => {
  const takes = talk({ 9: ASKS });
  assert.deepEqual(short(takes, [1, 4, 9, 14, 19, 24, 30]).in, [1, 4, 14, 19, 24, 30]);
  assert.deepEqual(short(takes, [1, 4, 9, 14, 19, 30]).in, [1, 4, 9, 10, 14, 19, 30], 'with room both are in');
  assert.deepEqual(short(takes, [1, 4, 9, 10, 14, 19, 24, 30]).in, [1, 4, 9, 10, 14, 19, 24, 30], 'the AI wanted both: its choice stays');
});

test('an opening question that hangs on the sentence before it brings that one too', () => {
  const takes = talk({ 2: 'Lekin usse kya hua ?' });
  assert.deepEqual(short(takes, [2, 9, 14, 19, 30]).in, [1, 2, 3, 9, 14, 19, 30]);
  assert.deepEqual(short(takes, [2, 3, 9, 14, 19, 24, 28, 30]).in, [1, 2, 3, 9, 14, 19, 24, 28, 30], 'and does not go where it is a little too long');
});

test('two questions one after the other: both go with the answer, or all three stay', () => {
  const takes = talk({ 9: ASKS, 10: ASKS });
  assert.deepEqual(short(takes, [1, 9, 14, 19, 30]).in, [1, 9, 10, 11, 14, 19, 30]);
  assert.deepEqual(short(takes, [1, 4, 9, 14, 19, 24, 30]).in, [1, 4, 14, 19, 24, 30]);
  assert.deepEqual(short(takes, [1, 4, 9, 10, 14, 19, 24, 30]).in, [1, 4, 14, 19, 24, 30]);
});

/** Sentence 19 says every word of sentence 4 again after a "toh": the AI wanted both, and the app hears that they are one. */
const TWICE = (() => {
  const [{ words }] = talk({ 9: ASKS });
  const [four, nineteen] = [3 * WORDS, 18 * WORDS];
  const again = (i) => (i === nineteen ? 'Toh' : words[i - nineteen + four - 1].text);
  return [{ id: 'a', words: words.flatMap((w, i) => (i === four + WORDS - 1 ? [] : i === four + WORDS - 2 ? [{ ...w, text: `${w.text}.` }] : i >= nineteen && i < nineteen + WORDS ? [{ ...w, text: `${again(i)}${i === nineteen + WORDS - 1 ? '.' : ''}` }] : [w])) }];
})();

test('before a question goes, a line that another line of the short version says again goes', () => {
  assert.deepEqual(short(TWICE, [1, 4, 9, 14, 19, 24, 30]).in, [1, 9, 10, 14, 19, 24, 30], 'the later telling stays');
  assert.deepEqual(short(TWICE, [1, 4, 9, 19, 24, 30]).in, [1, 4, 9, 10, 19, 24, 30], 'with room both tellings are in');
});

test('a line whose other telling is not in the short version is not the one to go', () => {
  assert.deepEqual(short(TWICE, [1, 4, 9, 14, 16, 24, 30]).in, [1, 4, 14, 16, 24, 30], 'the question goes, what he said is still said');
});

test('the answer he gave twice is taken where it stays', () => {
  const takes = [take('a', ['Hum sab ek purane ghar mein rehte the', 'Kyun tapakta tha hamara rasoi ka nal', 'Rubber washer poora kaala aur sakht ho chuka tha', 'Mere bhai ne chhat ki tanki dekhi', 'Pados wale uncle ne poori garmi pankha chalaya', // hinglish-ok: made-up talk
    'Rubber washer poora kaala aur sakht ho chuka tha', 'Shop wala Sunday ko band rehta hai', 'Pehle neeche wala valve band karo', 'Phir naya washer daal do', 'Apne ghar ka har nal aaj raat ek baar check karo'])]; // hinglish-ok: made-up talk
  const got = short(takes, [1, 2, 8, 10], { seconds: 16, count: 10 });
  assert.deepEqual(got.in, [1, 2, 6, 8, 10]);
});

test('the edit that is made: too long for a post in both versions, it opens on the full one and offers the other', () => {
  const pkg = { topic: { title: 'Made up' }, scenes: [] };
  const answer = Array.from({ length: 30 }, (_, i) => ({ use: true, reason: null, sameAs: null, short: i === 0 || (i > 2 && i < 20) || i === 29 }));
  const { next } = makeFirstEdit({ pkg, takes: talk({}), answer, rate: { seconds: 60, pause: 1, speed: 1 } });
  assert.equal(next.takePlan.short.cut, undefined, 'no line is out by itself');
  assert.equal(next.takePlan.short.out.length, 11);
});
