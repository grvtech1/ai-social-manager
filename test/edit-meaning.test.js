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
  assert.deepEqual(plan(SCRIPT, say('teen din mein tees hazaar log aaye', 1)).lines[0].check, { kind: 'added', text: 'tees hazaar' });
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

test('a later telling with its number not heard is only a worse one: not named', () => {
  assert.equal(plan(PRICE, [...say('iska daam sirf 500 rupaye hai', 1), ...say('iska daam sirf rupaye hai', 9)]).lines[0].check, undefined);
});

test('"yahi" is not "nahi": two words that sound alike but turn the meaning are not one word', () => {
  assert.equal(plan('Yahi naya feature sabke liye free hai.', say('nahi naya feature sabke liye free hai', 1)).lines[0].check.kind, 'added');
});

test('a correction he said right after the line is named: the cut takes it out of the video', () => {
  const words = [...say('iska daam sirf 500 rupaye hai nahi 900 rupaye hai', 1), ...say('ye offer aaj raat tak hi chalega', 5.2)];
  const p = plan([PRICE, 'Ye offer aaj raat tak hi chalega.'], words);
  assert.deepEqual([p.lines[0].check.kind, p.lines[0].check.text], ['cut', 'nahi 900 rupaye hai']);
  // The same at the end of a take, and never for the noise of a retake.
  assert.equal(plan(PRICE, say('iska daam sirf 500 rupaye hai nahi 900 rupaye hai', 1)).lines[0].check.kind, 'cut');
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

/** Chunks said one after the other, a short breath between them. */
const chunks = (list) => list.reduce((out, c) => [...out, ...say(c, out.length ? out.at(-1).end + 0.3 : 1)], []);
const checksOf = (script, said) => plan(script, chunks(said)).lines.map((l) => l.check).filter(Boolean);

test('what turns a line is named wherever he said it: inside it, right beside it, in another unit or order', () => {
  for (const [script, said] of [
    [[FREE], ['aisa bilkul nahi hai ki ye naya feature sabke liye free hai']],
    [[FREE], ['ye naya feature sabke liye free hai bilkul nahi']],
    [[FREE, 'Aaj hi try karo aap sab log.'], ['ye naya feature sabke liye free hai nahi free nahi', 'aaj hi try karo aap sab log']],
    [[PRICE], ['iska daam sirf 500 rupaye hai sorry 900 rupaye']],
    [['OTP kisi ko batana hai aapko.'], ['otp kisi ko bilkul na batana hai aapko']],
    [[FREE], ['ये नया feature सबके लिए free है ही नहीं']],
    [['Ye app sabke liye free hai.', 'Isme ads hain kaafi saare.'], ['ye app sabke liye free hai bilkul nahi', 'isme ads hain kaafi saare']],
    [['10 lakh log ise use karte hain.'], ['10 crore log ise use karte hain']],
    [['1 lakh log ise use karte hain.'], ['do lakh log ise use karte hain']],
    [['Isme sirf do minute lagte hain.'], ['isme sirf ek minute lagte hain']],
    [['It takes only five days to finish.'], ['it takes only ten days to finish']],
    [['Iska daam ab ho gaya hai.'], ['iska daam ab aadha ho gaya hai']],
    [['Iska kharcha ab lagega aapko.'], ['iska kharcha ab dugna lagega aapko']],
    [[PRICE], ['iska daam sirf 500 dollar hai']],
    [['Isme 5 se 10 minute lagte hain.'], ['isme 10 minute lagte hain']],
    [['Pehle 500 tha ab 100 rupaye hai.'], ['pehle 100 tha ab 500 rupaye hai']],
    [['Ye button dabana hai aapko.'], ['kabhi mat ye button dabana hai aapko']],
    [['Ye button dabana hai aapko.'], ['bilkul mat ye button dabana hai aapko']],
    [[FREE], ['ye mat socho ye naya feature sabke liye free hai']],
    [['Aapko sirf button dabana hai bas.'], ['aapko sirf teen baar button dabana hai bas']],
    [['Aap isko free mein use karo.'], ['aap isko 3 baar free mein use karo']],
    [['Aapko free account milega abhi.'], ['aapko 5 free account milega abhi']],
    [['Ye tool 10x tez hai pehle se.'], ['ye tool 2x tez hai pehle se']],
    [[PRICE], ['iska daam sirf saadhe 500 rupaye hai']],
    [['2 lakh log ise use karte hain.'], ['sawa 2 lakh log ise use karte hain']],
    [['Isme 10 GB storage milta hai aapko.'], ['isme 10 MB storage milta hai aapko']],
    [[FREE, 'Aaj hi try karo aap sab log.'], ['ye naya feature sabke liye free hai nahi aaj hi try karo aap sab log']],
  ]) assert.equal(checksOf(script, said).length, 1, said.join(' / '));
});

test('no line is named for the same number said another way, a retake, the next line, or a sentence of his own', () => {
  for (const [script, said] of [
    [['Ye tool abhi bilkul free hai.', '2 minute ka kaam hai.'], ['ye tool abhi bilkul free hai', '2 minute ka kaam hai', '2 minute ka kaam hai']],
    [['Ye app sabse aage hai.', 'Iska naya plan ab sasta sirf 99 rupaye hai.'], ['ye app sabse aage hai', 'iska naya plan ab', 'iska naya plan ab sasta sirf 99 rupaye hai']],
    [['5000 log aaye the wahan.'], ['paanch hazaar log aaye the wahan']],
    [['2026 me ye sab badal jayega.'], ['do hazaar chhabbis me ye sab badal jayega']],
    [['GPT 5.6 aa gaya hai aaj.'], ['gpt 5 point 6 aa gaya hai aaj']],
    [['GPT 5.6 aa gaya hai aaj.'], ['gpt paanch point chhe aa gaya hai aaj']],
    [['GPT 5.6 aa gaya hai aaj.'], ['gpt 5 6 aa gaya hai aaj']],
    [['2026 me ye sab badal jayega.'], ['twenty 26 me ye sab badal jayega']],
    [['Ye sab 2026 me badal jayega.'], ['ye sab 20 26 me badal jayega']],
    [['Call karo 9876543210 par abhi.'], ['call karo 98765 43210 par abhi']],
    [['Iska daam 1,999 rupaye hai abhi.'], ['iska daam unnis sau ninyanve rupaye hai abhi']],
    [['Pehli galti ye hai dosto.'], ['pehli galti 1 ye hai dosto']],
    [['Aakhri tarika sabse aasan hai.'], ['aakhri tarika number 3 sabse aasan hai']],
    [[FREE], ['ye naya feature sabke liye free hai aur mere dost ko ab tak pata nahi tha']],
    [[PRICE], ['iska daam sirf 500 rupaye hai aur 2 minute me ho jata hai']],
    [[FREE], ['nahi nahi ruko', 'ye naya feature sabke liye free hai']],
    [[FREE], ['ye naya feature sabke liye free hai na']],
    [['Ye 2.5 lakh ka plan hai aapke liye.'], ['ye do lakh pachas hazaar ka plan hai aapke liye']],
    [['Iska daam 1.5 hazaar rupaye hai abhi.'], ['iska daam ek hazaar paanch sau rupaye hai abhi']],
    [['Ye tool abhi bilkul free hai.', 'Ads nahi hai.'], ['ye tool abhi bilkul free ads nahi hai']],
    [['Ye tool 10x tez hai pehle se.'], ['ye tool 10x tez hai pehle se']],
    [['Iska daam sirf 550 rupaye hai.'], ['iska daam sirf saadhe paanch sau rupaye hai']],
    [['1.25 lakh log ise use karte hain.'], ['sawa lakh log ise use karte hain']],
    [['Gemini 3.0 sabse tez model hai abhi.'], ['gemini teen point zero sabse tez model hai abhi']],
    [['Ek baar try karo to pata chalega.'], ['ek baar try karo na to pata chalega']],
    [[FREE], ['ye naya feature sabke liye free hai pata nahi record hua']],
    [[FREE], ['ye naya feature sabke liye free hai follow karna mat bhoolna']],
    [['Aap ek baar try karke dekho.'], ['aap 1 baar try karke dekho']],
    [['Google ne tool nikala hai aaj.'], ['google ne 1 naya tool nikala hai aaj']],
    [[FREE], ['tension mat lo yaar ye naya feature sabke liye free hai']],
  ]) assert.deepEqual(checksOf(script, said), [], said.join(' / '));
});

test('words of a line itself are never taken for side talk or for counting', () => {
  for (const [script, said] of [
    ['Aapko pata hai ye tool free hai.', 'aapko pata nahi hai ye tool free hai'], ['Ye baat kisi ko pata nahi hai.', 'ye baat kisi ko pata hai'],
    ['Aage kya hoga sabko pata hai.', 'aage kya hoga sabko pata nahi'], ['Dhyan rakho aapka data leak ho.', 'dhyan rakho aapka data leak na ho'],
    ['Dhyan rakho aapka data leak na ho.', 'dhyan rakho aapka data leak ho'], ['Password likhna mat bhoolna aaj.', 'password likhna bhoolna aaj'],
    ['Pehle mahine sab kuch free hai.', 'pehle teen mahine sab kuch free hai'], ['Pehle din sab kuch free hai.', 'pehle 7 din sab kuch free hai'], ['Pehle 3 mahine sab free hai.', 'pehle छह mahine sab free hai'], ['Ye offer din ke liye hai.', 'ye offer 1 din ke liye hai'], ['Offer ke aakhri din yaad rakho.', 'offer ke aakhri 2 din yaad rakho'],
  ]) assert.equal(checksOf([script], [said]).length, 1, said);
  const both = plan(['Ye feature abhi free hai.', 'Nahi samjhe to comment karo.'], say('ye feature abhi free bilkul nahi hai samjhe to comment karo', 1));
  assert.equal(both.lines.filter((l) => l.check).length, 1);
  assert.deepEqual(checksOf(['Aapko kuch naya seekhna hai.'], ['aapko kuch naya seekhna chah hai']), []);
  assert.deepEqual(checksOf(['Ye kaam ek din me hoga.'], ['ye kaam 1 din me hoga']), []);
});

test('two lines never play the same words, and the note says "added" for a word that stays in the video', () => {
  const words = say('ye tool abhi bilkul free ads nahi hai', 1);
  const p = plan(['Ye tool abhi bilkul free hai.', 'Ads nahi hai.'], words);
  assert.deepEqual([heardIn(p, words), heardIn(p, words, 1)], ['ye tool abhi bilkul free', 'ads nahi hai']);
  const stays = plan([FREE, 'Aaj hi try karo aap sab log.'], say('ye naya feature sabke liye free hai nahi aaj hi try karo aap sab log', 1));
  assert.deepEqual(stays.lines[0].check, { kind: 'added', text: 'nahi' });
});

test('a number is kept whole, at the start of a line and inside it', () => {
  for (const [script, said] of [['5000 log aaye the wahan.', 'paanch hazaar log aaye the wahan'], ['GPT 5.6 aa gaya hai aaj.', 'gpt 5 point 6 aa gaya hai aaj'], ['2026 me ye sab badal jayega.', 'do hazaar chhabbis me ye sab badal jayega'], ['2026 me ye sab badal jayega.', 'twenty 26 me ye sab badal jayega'],
    ['Ye 2.5 lakh ka plan hai aapke liye.', 'ye do lakh pachas hazaar ka plan hai aapke liye'], ['Iska daam 1.5 hazaar rupaye hai abhi.', 'iska daam ek hazaar paanch sau rupaye hai abhi'], ['Gemini 3.0 sabse tez model hai abhi.', 'gemini teen point zero sabse tez model hai abhi']]) { // hinglish-ok: words he says
    const words = say(said, 1);
    assert.equal(heardIn(plan(script, words), words), said);
  }
});

test('a telling he broke off at its "nahi" is not used while another take has the whole line', () => {
  const p = plan(FREE, [say('ye naya feature sabke liye free nahi', 1), say('ye naya feature sabke liye free hai', 1)]);
  assert.deepEqual([p.lines[0].take, p.lines[0].check], ['T2', undefined]);
});
