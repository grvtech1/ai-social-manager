// Words that change what a sentence means ("nahi", a number, a price) are never cut out of his telling in silence, and a
// telling that says the script's meaning is used before one that does not. Found 25 Dec 2026 by running the chooser on
// made-up words: said "free bilkul nahi hai", the video said "free hai".
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { tokensOf } from '../src/edit/tokens.js';
import { scriptLines } from '../src/edit/lines.js';
import { chooseStory, chooseStoryFromTranscripts } from '../src/edit/choose.js';
import { storyPlan } from '../src/content/story-plan.js';
import { takePlanSchema } from '../src/content/package-schema.js';

const say = (text, t0, step = 0.4) => text.split(' ').map((w, i) => ({ text: w, start: t0 + i * step, end: t0 + i * step + step - 0.08 }));
const linesOf = (...texts) => scriptLines({ scenes: texts.map((narration, i) => ({ id: `s${i + 1}`, narration })) });
const plan = (script, takes, opts) => chooseStoryFromTranscripts(linesOf(...[script].flat()), Array.isArray(takes[0]) ? takes.map((words, i) => ({ id: `T${i + 1}`, words })) : [{ id: 'T1', words: takes }], tokensOf, opts);
/** What the video says for a line: the kept span without its cut-outs. */
const heardIn = (p, words, k = 0) => {
  const line = p.lines[k];
  const cuts = p.pieces.flatMap((x) => x.cutouts);
  return words.filter((w) => w.start >= line.start - 0.01 && w.end <= line.end + 0.01 && !cuts.some((c) => w.start >= c.start - 0.01 && w.end <= c.end + 0.01)).map((w) => w.text).join(' ');
};
const FREE = 'Ye naya feature sabke liye free hai.';
const PRICE = 'Iska daam sirf 500 rupaye hai.';

test('an added "nahi" is never cut out, one word or a run of them, and the line says so', () => {
  for (const [said, text] of [['free bilkul nahi hai', 'bilkul nahi'], ['free nahi hai', 'nahi'], ['free bilkul bhi nahi hai', 'bilkul bhi nahi'], ['free not at all hai', 'not at all']]) {
    const words = say(`ye naya feature sabke liye ${said}`, 1);
    const p = plan(FREE, words);
    assert.equal(heardIn(p, words), `ye naya feature sabke liye ${said}`);
    assert.deepEqual([p.lines[0].check.kind, p.lines[0].check.text], ['added', text]);
  }
});

test('a number he put in place of the script\'s is never cut out: "500 nahi 900 rupaye"', () => {
  const words = say('iska daam sirf 500 nahi 900 rupaye hai', 1);
  const p = plan(PRICE, words);
  assert.equal(heardIn(p, words), 'iska daam sirf 500 nahi 900 rupaye hai');
  assert.deepEqual([p.lines[0].check.kind, p.lines[0].check.text], ['added', 'nahi 900']);
});

test('another number at the script\'s place is named; the same number said another way is not', () => {
  const other = plan(PRICE, say('iska daam sirf 900 rupaye hai', 1));
  assert.deepEqual([other.lines[0].check.kind, other.lines[0].check.text], ['added', '900']);
  for (const [script, said] of [[PRICE, 'iska daam sirf paanch sau rupaye hai'], ['Iska daam sirf 5,000 rupaye hai.', 'iska daam sirf 5000 rupaye hai'],
    ['Iska daam sirf 5000 rupaye hai.', 'iska daam sirf 5,000 rupaye hai'], ['Ye kaam sirf 2 mahine ka hai.', 'ye kaam sirf do maheene ka hai'],
    ['Iska daam sirf 5 lakh rupaye hai.', 'iska daam sirf paanch lakh rupaye hai'], ['Naya model GPT 5.6 aaj aa gaya hai.', 'naya model gpt five point six aaj aa gaya hai'],
    ['Iska daam sirf 500 rupaye hai.', 'iska daam sirf five hundred rupaye hai']]) {
    assert.equal(plan(script, say(said, 1)).lines[0].check, undefined, said);
  }
});

test('a number changed inside a longer one is named: "tees hazaar" for 20 hazaar; one the recogniser wrote in letters is not', () => {
  const SCRIPT = 'Teen din mein 20 hazaar log aaye.';
  assert.deepEqual(plan(SCRIPT, say('teen din mein tees hazaar log aaye', 1)).lines[0].check, { kind: 'added', text: 'tees' });
  assert.equal(plan(SCRIPT, say('teen din mein bees hazaar log aaye', 1)).lines[0].check, undefined);
  assert.equal(plan('24 December ko launch hua tha.', say('chaubees December ko launch hua tha', 1)).lines[0].check, undefined);
});

test('one "no" for another is the same meaning: "kabhi nahi batana" for "kabhi mat batana"', () => {
  assert.equal(plan('OTP kabhi mat batana kisi ko.', say('OTP kabhi nahi batana kisi ko', 1)).lines[0].check, undefined);
  assert.deepEqual(plan('OTP kabhi mat batana kisi ko.', say('OTP kabhi batana kisi ko', 1)).lines[0].check, { kind: 'missing', text: 'mat' });
});

test('a slip he put right himself is still cut: "900 nahi 500", "500 900 500", "nahi nahi", a restart', () => {
  for (const [script, said, video] of [[PRICE, 'iska daam sirf 900 nahi 500 rupaye hai', 'iska daam sirf 500 rupaye hai'],
    [PRICE, 'iska daam sirf 900 sorry 500 rupaye hai', 'iska daam sirf 500 rupaye hai'],
    ['Ye naya feature sabke liye free nahi hai.', 'ye naya feature sabke liye free nahi nahi hai', 'ye naya feature sabke liye free nahi hai'],
    ['Ye naya feature sabke liye free nahi hai.', 'ye naya feature sabke liye free nahi hai nahi hai', 'ye naya feature sabke liye free nahi hai']]) {
    const words = say(said, 1);
    const p = plan(script, words);
    assert.equal(heardIn(p, words), video, said);
    assert.equal(p.lines[0].check, undefined, said);
  }
});

test('a telling that says the script is used before one that changes it, in the same take or another; the later one is named', () => {
  const clean = say('ye naya feature sabke liye free hai', 1);
  const other = say('ye naya feature sabke liye free nahi hai', 9);
  const same = plan(FREE, [...clean, ...other]);
  assert.equal(same.lines[0].start, 1);
  assert.deepEqual(same.lines[0].check, { kind: 'added', text: 'nahi', other: { take: 'T1', start: 9, end: other.at(-1).end } });
  const across = plan(FREE, [clean, other]);
  assert.deepEqual([across.lines[0].take, across.lines[0].check.kind, across.lines[0].check.other.take], ['T1', 'added', 'T2']);
  // Said wrong first and right after: nothing to tell him.
  const fixed = plan(FREE, [...say('ye naya feature sabke liye free nahi hai', 1), ...say('ye naya feature sabke liye free hai', 9)]);
  assert.deepEqual([fixed.lines[0].start, fixed.lines[0].check], [9, undefined]);
});

test('the script\'s own "nahi" not said is named, and a telling that says it is used first', () => {
  const NOT_FREE = 'Ye naya feature sabke liye free nahi hai.';
  const without = say('ye naya feature sabke liye free hai', 9);
  assert.deepEqual(plan(NOT_FREE, without).lines[0].check, { kind: 'missing', text: 'nahi' });
  const both = plan(NOT_FREE, [...say('ye naya feature sabke liye free nahi hai', 1), ...without]);
  assert.equal(both.lines[0].start, 1);
  assert.deepEqual([both.lines[0].check.kind, both.lines[0].check.other.start], ['missing', 9]);
  // The recogniser's own spelling of it is not a missing word.
  assert.equal(plan(NOT_FREE, say('ye naya feature sabke liye free nai hai', 1)).lines[0].check, undefined);
});

test('"yahi" is not "nahi": two words that sound alike but turn the meaning are not one word', () => {
  assert.equal(plan('Yahi naya feature sabke liye free hai.', say('nahi naya feature sabke liye free hai', 1)).lines[0].check.kind, 'added');
});

test('a correction he said right after the line is named: the cut takes it out of the video', () => {
  const words = [...say('iska daam sirf 500 rupaye hai nahi 900 rupaye hai', 1), ...say('ye offer aaj raat tak hi chalega', 5.2)];
  const p = plan([PRICE, 'Ye offer aaj raat tak hi chalega.'], words);
  assert.deepEqual([p.lines[0].check.kind, p.lines[0].check.text], ['after', 'nahi 900 rupaye hai']);
  // The same at the end of a take, and never for the noise of a retake.
  assert.equal(plan(PRICE, say('iska daam sirf 500 rupaye hai nahi 900 rupaye hai', 1)).lines[0].check.kind, 'after');
  assert.equal(plan(PRICE, say('iska daam sirf 500 rupaye hai nahi nahi dobara', 1)).lines[0].check, undefined);
  assert.equal(p.lines[1].check, undefined);
});

test('his own choice of a telling stands, with its words named', () => {
  const clean = say('ye naya feature sabke liye free hai', 1);
  const other = say('ye naya feature sabke liye free nahi hai', 9);
  const p = plan(FREE, [...clean, ...other], { choices: [{ lineId: linesOf(FREE)[0].id, takeId: 'T1', start: 9, end: other.at(-1).end }] });
  assert.deepEqual([p.lines[0].start, p.lines[0].check.kind], [9, 'added']);
});

test('no false alarm on his real takes (review 104): the same choices and cuts, no line named', () => {
  const FX = JSON.parse(fs.readFileSync(new URL('./fixtures/edit-104.json', import.meta.url), 'utf8'));
  const takes = FX.takes.map((t) => ({ id: t.id, words: t.words.flatMap((w) => tokensOf(w.w).map((tk) => ({ t: tk, s: w.s, e: w.e }))) }));
  const p = chooseStory(scriptLines({ scenes: FX.scenes }), takes);
  assert.deepEqual(p.lines.filter((l) => l.check).map((l) => [l.text, l.check]), []);
});

test('the saved plan carries it, and its schema keeps it', () => {
  const p = storyPlan({ scenes: [{ id: 's1', narration: FREE }], takes: [{ id: 'A', words: [...say('ye naya feature sabke liye free hai', 1), ...say('ye naya feature sabke liye free nahi hai', 9)] }] });
  assert.deepEqual([p.lines[0].check.kind, p.lines[0].check.other.takeId, p.lines[0].check.other.take], ['added', 'A', undefined]);
  assert.deepEqual(takePlanSchema.parse(p).lines[0].check, p.lines[0].check);
});
