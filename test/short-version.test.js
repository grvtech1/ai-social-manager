// The short version of a first edit (src/edit/short-version.js): what the free AI needs for about N seconds, checked by the app before it is
// offered. Each check is also broken once in a copy of the source, and the same case then fails. Made-up words only.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { firstEdit, sentencesOfTakes } from '../src/edit/first-edit.js';
import * as real from '../src/edit/short-version.js';
import { asks, readerOf } from '../src/edit/first-edit-words.js';
import { take } from './first-edit-helpers.js';
import { broken, recording, seeded } from './first-edit-promise-world.js';
import { DRIP, DRIP_ANSWER, needing } from './short-version-fixture.js';

const RATE = Object.freeze({ seconds: 28, pause: 1, speed: 1 });
/** The short version of the made-up talk by `answer`, as the places (from 1) it keeps, or what else it says. */
function keeps(answer, { rate = RATE, how = real, takes = DRIP } = {}) {
  const { lines } = firstEdit({ takes, answer });
  const short = how.shortVersion({ takes, lines, answer, rate });
  if (!short || short.failed) return short;
  const out = short.out.map((o) => o.at);
  return lines.flatMap((l, i) => (l.state !== 'out' && !out.includes(i) ? [i + 1] : []));
}
const FAILED = { failed: true };
/** The same talk, where sentence 10 asks what 11 answers. */
const ASKED = DRIP.map((t, n) => (n ? t : { ...t, words: t.words.map((w, i) => (i === t.words.length - 1 ? { ...w, text: 'thi?' } : w)) }));

/** short-version.js from a copy in which `from` reads `to`. */
async function mutant(t, from, to) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'short-rule-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const at = new URL('../src/edit/short-version.js', import.meta.url);
  const code = fs.readFileSync(at, 'utf8');
  assert.ok(code.includes(from), `the rule is still written as ${from}`);
  fs.writeFileSync(path.join(dir, 'package.json'), '{"type":"module"}');
  fs.writeFileSync(path.join(dir, 'short.js'), code.replace(from, to).replace(/from '(\.[^']+)'/g, (_, other) => `from '${new URL(other, at).href}'`));
  return import(pathToFileURL(path.join(dir, 'short.js')).href);
}

const GOOD = [1, 5, 6, 8, 9, 10, 11, 13, 14, 17];
test('a good answer: the sentences it needs, in his order, with what each left-out one is and the length', () => {
  assert.deepEqual(keeps(DRIP_ANSWER), GOOD);
  const { lines } = firstEdit({ takes: DRIP, answer: DRIP_ANSWER });
  const short = real.shortVersion({ takes: DRIP, lines, answer: DRIP_ANSWER, rate: RATE });
  assert.ok(short.seconds > 14 && short.seconds < 35, `${short.seconds}`);
  assert.equal(short.opens, false);
  const once = real.shortVersion({ takes: DRIP, lines, answer: DRIP_ANSWER, rate: RATE }).out.filter((o) => o.once).map((o) => o.at + 1);
  assert.deepEqual(once, [3, 4, 12, 15], 'what he said twice is not called said once');
});

test('a telling the AI picked out of two or more is not "said only once"', () => {
  const { lines } = firstEdit({ takes: DRIP, answer: DRIP_ANSWER });
  const onceOf = (more) => real.shortVersion({ takes: DRIP, lines, answer: DRIP_ANSWER, rate: RATE, ...more }).out.filter((o) => o.once).map((o) => o.at + 1);
  assert.deepEqual(onceOf({ answer: DRIP_ANSWER.map((a, i) => (i === 6 ? { ...a, sameAs: 2 } : a)) }), [4, 12, 15], 'another line is a repeat of it');
  assert.deepEqual(onceOf({ lines: lines.map((l, i) => (i === 6 ? { ...l, like: 3 } : l)) }), [3, 12, 15], 'the app heard it in another line');
  assert.deepEqual(onceOf({ groups: [[11, 14]] }), [3, 4], 'the app put it beside another telling');
});

test('a line of the short version is never settled onto its twin: the short one would lose both tellings', () => {
  const line = (more) => ({ state: 'ask', why: 'again', like: null, facts: [], ...more });
  const lines = [line({ twin: 1 }), line({ twin: 0 }), line({ state: 'in', why: null })];
  assert.deepEqual(real.askedLess(lines, { out: [{ at: 1 }] }).map((l) => l.state), ['ask', 'in', 'in']);
  assert.deepEqual(real.askedLess(lines, { out: [{ at: 0 }] }).map((l) => l.state), ['in', 'ask', 'in']);
  assert.deepEqual(real.askedLess(lines, { out: [{ at: 0 }, { at: 1 }] }).map((l) => l.state), ['out', 'in', 'in']);
});

// [what, the answer, more, what comes out, the rule in the source, broken]
const CASES = [
  ['fewer than three sentences are no version', needing(1, 17), {}, FAILED, 'return places.length >= LEAST_LINES;', 'return true;'],
  ['a version that stops in the middle of the story has no ending', needing(1, 5, 6, 8, 9, 10), {}, FAILED, 'function endsWell(places, full, lines) {', 'function endsWell(places, full, lines) { return true;'],
  ['"kyunki ..." brings the sentence before it with it', needing(1, 5, 6, 9, 10, 17), {}, [1, 5, 6, 8, 9, 10, 17], 'inIt.add(full[n - 1])', 'inIt.add(full[n])'],
  ['or it goes too, when there is no room for both', needing(1, 5, 6, 9, 10, 17), { rate: { ...RATE, seconds: 14 } }, [1, 5, 6, 10, 17], 'inIt.delete(i);', ';'],
  ['nearly everything is no short version', DRIP_ANSWER.map((a, i) => ({ ...a, short: i !== 3 })), { rate: { ...RATE, seconds: 14 } }, FAILED, 'function rightLength(seconds, whole, target) {', 'function rightLength(seconds, whole, target) { return true;'],
  ['a question brings its answer with it', needing(1, 5, 6, 8, 9, 10, 17), { takes: ASKED }, [1, 5, 6, 8, 9, 10, 11, 17], 'inIt.add(answer)', 'inIt.add(i)'],
  ['a sentence that is out in the full version is taken where it is said again', needing(1, 5, 6, 8, 10, 16), {}, [1, 5, 6, 8, 10, 17], 'lines[i].like === null ? [] : [lines[i].like]', '[]'],
];
for (const [what, answer, more, expected, from, to] of CASES) {
  test(what, async (t) => {
    assert.deepEqual(keeps(answer, more), expected);
    assert.notDeepEqual(keeps(answer, { ...more, how: await mutant(t, from, to) }), expected, 'with the rule broken it is seen');
  });
}

/** 17 sentences: it opens on a question, and its answer is the third one. */
const OPENS_ASKING = ['Kitna paani tapakta nal ek saal mein kha jaata hai', 'Pados wale uncle ne poori garmi mein kabhi yeh socha hi nahi tha aur mujhse bhi yahi bola', 'Ek saal mein 9000 litre',
  'Phir maine ek balti neeche rakhi aur ghante gine', 'Subah tak balti 12 litre bhar chuki thi', 'Mere bhai ne chhat ki tanki dekhi', 'Plumber ne 800 rupaye maange the', 'kyunki uske hisaab se poori pipe badalni thi',
  'Asli kharabi ek chhote rubber washer mein thi', 'Washer hardware shop par 10 rupaye ka milta hai', 'Shop wala Sunday ko band rehta hai', 'Pehle neeche wala valve band karo', 'Phir nal kholo aur washer badal do',
  'Purana washer kaala aur sakht ho jaata hai', 'Naya washer do saal chalta hai', 'Chhat par bhi ek nal tapak raha tha', 'Apne ghar ka har nal aaj raat ek baar check karo'];
const chosen = (...places) => OPENS_ASKING.map((_, i) => ({ use: true, reason: null, sameAs: null, short: places.includes(i + 1) }));

test('the answer to "how much" is the sentence with the number: a question never cancels the whole short version', () => {
  const takes = [take('a', OPENS_ASKING)];
  const wanted = OPENS_ASKING.flatMap((_, i) => (i === 1 || i === 5 ? [] : [i + 1]));
  assert.deepEqual(keeps(chosen(...wanted), { takes, rate: { ...RATE, seconds: 40 } }), wanted, 'the answer he gave two sentences later is in the choice of the AI');
  assert.deepEqual(keeps(chosen(...wanted.filter((n) => n !== 7)), { takes, rate: { ...RATE, seconds: 40 } }), wanted, 'the sentence that another one hangs on still comes');
  assert.deepEqual(keeps(chosen(1, 3, 4, 5, 9, 13, 17), { takes, rate: { ...RATE, seconds: 40 } }), [1, 3, 4, 5, 9, 13, 17], 'what he said between the two stays out, as the AI chose');
  assert.deepEqual(keeps(chosen(1, 4, 5, 9, 13, 17), { takes, rate: { ...RATE, seconds: 40 } }), [1, 3, 4, 5, 9, 13, 17], 'and the number comes when the AI forgot it');
});

test('"what I found" and "how I fixed it" ask nothing', () => {
  for (const text of ['What I found is simple', 'How I fixed my tap', 'Why you should check it', 'Where we live']) assert.equal(asks(text), false, text);
  for (const text of ['What is this', 'How do I fix it', 'How much water is lost', 'Kitna paani jaata hai', 'Kyun tapakta hai nal', 'It drips every day?', 'यह क्या है']) assert.equal(asks(text), true, text);
});

test('what the app itself hears in another line is not called said only once', () => {
  let marks = 0;
  for (let seed = 0; seed < 150; seed += 1) {
    const { takes, answer } = recording(seed, 'roman');
    if (!answer) continue;
    const { lines, groups } = firstEdit({ takes, answer });
    const reader = readerOf(sentencesOfTakes(takes));
    const rand = seeded(seed + 500);
    const wants = answer.map((said) => ({ ...said, short: rand() < 0.4 }));
    const short = real.shortVersion({ takes, lines, groups, answer: wants, rate: { ...RATE, seconds: 20 } });
    for (const { at, once } of short?.out ?? []) {
      if (!once) continue;
      marks += 1;
      assert.ok(!lines.some((_, j) => reader.says(at, j) || reader.repeats(at, j)), `recording ${seed}, line ${at}`);
    }
  }
  assert.ok(marks > 50, `${marks} lines called said once`);
});

test('another length than his own is still offered when it is a third shorter than the full one', () => {
  assert.deepEqual(keeps(DRIP_ANSWER, { rate: { ...RATE, seconds: 16 } }), GOOD);
});

test('no version is made up: without an answer, without the field, and when the full one is short enough', () => {
  assert.equal(keeps(null), null);
  const old = DRIP_ANSWER.map(({ short: _short, ...a }) => a);
  assert.deepEqual(keeps(old), FAILED, 'an answer of before still makes the full version');
  assert.equal(keeps(DRIP_ANSWER, { rate: { ...RATE, seconds: 60 } }), null);
});

test('it opens on the short version only when the full one is longer than a post may be', () => {
  const slow = DRIP.map((t) => ({ ...t, words: t.words.map((w) => ({ ...w, start: w.start * 5, end: w.end * 5 })) }));
  const { lines } = firstEdit({ takes: slow, answer: null });
  assert.equal(real.shortVersion({ takes: slow, lines, answer: DRIP_ANSWER, rate: { ...RATE, seconds: 100 } }).opens, true);
});

test('what hangs on the sentence before it', () => {
  for (const text of ['kyunki usne bola', 'jo ki galat hai', 'Aur usmein paani tha', 'to uske baad woh gaya', 'But iske liye paise lage', 'क्योंकि पानी था']) assert.ok(real.hangs({ text }), text);
  for (const text of ['Aur nal band karo', 'But Sunday ko dukaan band thi', 'uske bhai ne bola', 'Washer kaala hai', 'Jab nal toota, paani behne laga']) assert.ok(!real.hangs({ text }), text);
});

test('beside a short version the full one asks less, and still nothing leaves that no staying line says', () => {
  const { lines } = firstEdit({ takes: DRIP, answer: DRIP_ANSWER });
  const left = [{ at: 6 }, { at: 15 }];
  const asked = (list) => list.flatMap((l, i) => (l.state === 'ask' ? [i + 1] : []));
  const settled = real.askedLess(lines, { out: left });
  assert.ok(asked(settled).length <= asked(lines).length);
  assert.deepEqual(real.askedLess(lines, { failed: true }), lines, 'with no short version he is asked as before');
  let fewer = 0;
  for (let seed = 0; seed < 300; seed += 1) {
    const { takes, answer } = recording(seed, 'roman');
    if (!answer) continue;
    const rand = seeded(seed + 9000);
    const edit = firstEdit({ takes, answer });
    const less = real.askedLess(edit.lines, { out: edit.lines.flatMap((l, at) => (l.state !== 'out' && rand() < 0.6 ? [{ at }] : [])) });
    assert.deepEqual(broken(takes, { lines: less }, answer), [], `recording ${seed}`);
    fewer += asked(edit.lines).length - asked(less).length;
  }
  assert.ok(fewer > 300, `${fewer} questions fewer`);
});
