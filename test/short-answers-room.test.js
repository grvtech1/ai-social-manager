// The answers a short version brings in (src/edit/short-version.js): each only where there is room, one after another, and never at the price of the length
// or of a line the AI chose. Sentences are made up. 30 Dec 2026: an independent reader found each of these on the first version of the rule.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { firstEdit } from '../src/edit/first-edit.js';
import { shortVersion } from '../src/edit/short-version.js';
import { checkAnswer } from '../src/edit/ask-meaning.js';
import { take } from './first-edit-helpers.js';

const THINGS = 'chhat gamla khidki darwaza paani kursi mez kitab ghadi pankha deewar sadak pahiya rassi balti chadar takiya thaali chammach katori patang dibba lota sandook jhola topi chashma joota kambal seedhi'.split(' ');
const sentence = (i) => [THINGS[i % 30], THINGS[(i * 7 + 3) % 30], THINGS[(i * 11 + 5) % 30], `${'na'.repeat(1 + (i % 3))}${THINGS[(i * 13 + 1) % 30]}${i}`, `${THINGS[(i * 17 + 2) % 30]}${i}`, THINGS[(i * 19 + 4) % 30], `hua${i}`].join(' ');
const said = (n, own = {}) => Array.from({ length: n }, (_, i) => own[i + 1] ?? sentence(i));
const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
const RATE = { seconds: 30, pause: 1, speed: 1 };

/** The take with each word of sentence n (from 1) said for `by` more seconds. */
function slow(t, n, by) {
  let at = 1;
  let moved = 0;
  return { ...t, words: t.words.map((w) => {
    const start = w.start + moved;
    if (at === n) moved += by;
    if (w.text.endsWith('.')) at += 1;
    return { ...w, start, end: w.end + moved };
  }) };
}
/** The version of a talk; the AI's answer by place, from 1. */
function made(takes, n, short, { parts = {}, links = {}, more = {}, rate = RATE } = {}) {
  const answer = Array.from({ length: n }, (_, i) => ({ use: true, reason: null, sameAs: null, short: short.includes(i + 1), ...(parts[i + 1] ? { part: parts[i + 1] } : {}), ...(links[i + 1] ? { answers: links[i + 1].map((x) => x - 1) } : {}), ...more[i + 1] }));
  const { lines, groups } = firstEdit({ takes, answer });
  assert.equal(lines.length, n);
  const v = shortVersion({ takes, lines, groups, answer, rate });
  assert.ok(v && !v.failed, 'there is a version');
  const out = v.out.map((o) => o.at + 1);
  return { keeps: range(1, n).filter((i) => lines[i - 1].state !== 'out' && !out.includes(i)), check: v.check, at: v.at === undefined ? undefined : v.at + 1, seconds: v.seconds, opens: v.opens };
}

test('answers do not make it longer than the length he asked for: what fits comes in, the rest is named', () => {
  const v = made([take('a', said(80))], 80, [...range(1, 19), 80], { parts: { 1: 'opening' }, links: Object.fromEntries(range(1, 8).map((i) => [i, [29 + i]])), rate: { ...RATE, seconds: 60 } });
  assert.ok(v.seconds <= 75, `${v.seconds} s`);
  assert.ok(v.keeps.includes(30), 'the first answer fits');
  assert.equal(v.check, 'left');
});

test('one answer that is too long keeps no other one out', () => {
  const v = made([slow(take('a', said(16)), 12, 3)], 16, [...range(1, 7), 16], { parts: { 1: 'opening', 2: 'opening' }, links: { 1: [10], 2: [12] } });
  assert.deepEqual([v.keeps.includes(10), v.keeps.includes(12), v.check, v.at], [true, false, 'left', 12]);
});

test('where the best answer is too long, the next one that says it is taken', () => {
  const v = made([slow(take('a', said(16)), 12, 3)], 16, [...range(1, 7), 16], { parts: { 1: 'opening' }, links: { 1: [12, 10] } });
  assert.deepEqual([v.keeps.includes(10), v.keeps.includes(12), v.check], [true, false, undefined]);
  assert.ok(v.seconds <= 35, `${v.seconds} s`);
});

test('a version that is too long without links takes no answer in to grow further', () => {
  const v = made([take('a', said(80))], 80, [...range(1, 24), 80], { parts: { 1: 'opening' }, links: Object.fromEntries(range(1, 20).map((i) => [i, [29 + i]])), rate: { ...RATE, seconds: 58 } });
  assert.ok(v.seconds > 58 * 1.25 && v.seconds < 80, `${v.seconds} s`);
  assert.equal(v.check, 'left');
});

test('an answer does not come in for lines the AI chose', () => {
  const own = Object.fromEntries([6, 9, 12].map((i) => [i, `Uske baad ${sentence(i)}`]));
  const chosen = [1, 2, 3, 6, 9, 12, 16];
  const of = (links) => made([take('a', said(16, own))], 16, chosen, { parts: { 1: 'opening' }, links, rate: { ...RATE, seconds: 26 } });
  assert.deepEqual(chosen.filter((i) => !of({}).keeps.includes(i)), [], 'without links they are all in');
  const v = of({ 1: [14] });
  assert.deepEqual([chosen.filter((i) => !v.keeps.includes(i)), v.keeps.includes(14), v.check, v.at], [[], false, 'left', 14]);
});

test('the answer to the opening comes before the answer to a later line, wherever they stand', () => {
  const v = made([take('a', said(16))], 16, [...range(1, 6), 16], { parts: { 2: 'opening', 16: 'outcome' }, links: { 1: [12], 2: [13] }, rate: { ...RATE, seconds: 20 } });
  assert.deepEqual([v.keeps.includes(13), v.keeps.includes(12), v.check, v.at], [true, false, 'left', 12]);
});

test('an answer that opens a question itself gets its answer too', () => {
  const v = made([take('a', said(16))], 16, [...range(1, 7), 16], { parts: { 1: 'opening' }, links: { 1: [10], 10: [12] } });
  assert.deepEqual([v.keeps.includes(10), v.keeps.includes(12), v.check], [true, true, undefined]);
  const later = made([take('a', said(16))], 16, [...range(1, 7), 16], { parts: { 1: 'opening' }, links: { 3: [10], 10: [12] } });
  assert.deepEqual([later.keeps.includes(10), later.keeps.includes(12)], [true, true], 'also when a later line opens it');
});

test('a link does not end the story: what the AI chose after the answer stays', () => {
  const chosen = [...range(1, 8), 12, 18, 19, 20];
  const v = made([take('a', said(20))], 20, chosen, { parts: { 1: 'opening' }, links: { 1: [12] }, rate: { ...RATE, seconds: 28 } });
  assert.deepEqual([v.keeps, v.check], [chosen, undefined]);
});

test('the note goes to the opening nothing answers, not to an answered one', () => {
  const v = made([take('a', said(16))], 16, [...range(1, 7), 10, 16], { parts: { 1: 'opening', 2: 'opening' }, links: { 1: [10] } });
  assert.deepEqual([v.check, v.at], ['unanswered', 2]);
});

test('a line said twice: the empty link of the telling that is out opens nothing', () => {
  const talk = said(16, { 1: sentence(1) });
  const v = made([take('a', talk)], 16, [...range(2, 8), 10, 16], { parts: { 2: 'opening' }, links: { 1: [], 2: [10] }, more: { 1: { use: false, reason: 'repeat', sameAs: 1 } } });
  assert.deepEqual([v.keeps.includes(1), v.check], [false, undefined]);
});

test('"why" comes in only with the sentence it hangs on, and only when it asks', () => {
  const seven = (text) => made([take('a', said(16, { 7: text }))], 16, [1, 2, 3, 4, 8, 9, 10, 16], { parts: { 1: 'opening', 8: 'why', 10: 'outcome' } }).keeps.includes(7);
  assert.equal(seven('To aakhir yeh sab kyun hua'), true);
  assert.equal(seven('Usmein aisa kyun hua'), false, 'it hangs on a sentence that is out');
  assert.equal(seven('Kyun ki sab log jaldi mein the'), false, '"kyun ki" is because');
  assert.equal(seven('Thats why sab log ghar chale gaye'), false);
});

test('an AI that writes an empty list on every sentence said nothing with it', () => {
  const answers = (links, short = () => true) => checkAnswer({ sentences: links.map((answered_by, i) => ({ id: `s${i + 1}`, use: true, short: short(i), part: i === 0 ? 'opening' : 'none', answered_by })) }, links.length).map((a) => a.answers);
  assert.deepEqual(answers([['s4'], [], [], [], [], []]), [[3], undefined, undefined, undefined, undefined, undefined]);
  assert.deepEqual(answers([['s4'], [], null, null, null, null]), [[3], [], undefined, undefined, undefined, undefined]);
  assert.deepEqual(answers([['s4'], [], [], null, null, null, null, null], (i) => i < 3), [[3], ...Array(7).fill(undefined)], 'also when it does so only on the lines it chose');
  assert.deepEqual(answers([[], [], [], [], [], []]), [[], ...Array(5).fill(undefined)], 'of the opening itself it is believed');
});
