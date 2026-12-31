// What the short version of a first edit may never lose: what its opening makes a stranger wait for, why it happened and what came of it. The free AI
// names those sentences (ask-meaning.js `part`), the app keeps them before it looks at the length (src/edit/short-version.js). Made-up words only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultSettings } from './helpers.js';
import { firstEdit } from '../src/edit/first-edit.js';
import { checkAnswer, meaningPrompt } from '../src/edit/ask-meaning.js';
import { shortVersion } from '../src/edit/short-version.js';
import { asks } from '../src/edit/first-edit-words.js';
import { makeFirstEdit } from '../src/content/first-edit-make.js';
import { placeholderPackage } from '../src/content/recording-package.js';
import { validatePackage } from '../src/content/package-schema.js';
import { withDelivery } from '../src/content/delivery.js';
import { applyEditorCommand } from '../src/content/edit-project.js';
import { settleMarks } from '../src/content/story-plan.js';
import { slipView } from '../public/v5/features/edit/first.view.js';
import { FIRST } from '../public/v5/strings/en.first.js';
import { take } from './first-edit-helpers.js';

/** The story ends at 13; what follows is talk about other things. The opening (1, 2) is no question. */
const SAID = [
  'Dukaan ka bada freezer raat ko chupchaap band ho gaya', // 1
  'Aur teen din tak ghar mein kisi ne dhyan nahi diya',
  'ki kya hua hai', // 3: the rest of 2, no question
  'Us hafte bahar bahut zyada garmi thi',
  'Freezer peeche wale chhote godaam mein rakha hai', // 5
  'Wahan din mein koi jaata nahi hai',
  'Bijli wale ne naya switch board lagaya tha', // 7
  'Usne galti se freezer ki line jodi hi nahi',
  'Kaagaz par bhi yeh baat likhi nahi thi', // 9
  'Saara ice cream pighal kar kharab ho gaya',
  'Budhwar ko chacha ne paani behta dekha', // 11
  'Guruwar ko mistri ne line phir se jod di',
  'Tab jaakar chauthe din freezer wapas chalu hua', // 13
  'Waise bijli ka bill bhi aajkal bahut aata hai',
  'Pankhe bhi purane ho chuke hain sab', // 15
  'Mausam ka bharosa ab kisi ko nahi raha',
  'Har cheez ko samajh kar istemaal karna chahiye', // 17
  'Hamein smart tareeke se kaam karna chahiye',
];
const TALK = [take('a', SAID)];
const RATE = Object.freeze({ seconds: 30, pause: 1, speed: 1 });
const [OPENING, WHY, OUTCOME] = ['opening', 'why', 'outcome'];
const used = { use: true, reason: null, sameAs: null };
/** The AI's checked answer: the places (from 1) of its short version, and the parts it named, as { place: part }. */
const answer = (short, parts = {}, more = {}) => SAID.map((_, i) => ({ ...used, short: short.includes(i + 1), ...(parts[i + 1] ? { part: parts[i + 1] } : {}), ...more[i + 1] }));
function made(said, { takes = TALK, rate = RATE } = {}) {
  const { lines, groups } = firstEdit({ takes, answer: said });
  const short = shortVersion({ takes, lines, groups, answer: said, rate });
  if (!short || short.failed) return short;
  const out = short.out.map((o) => o.at);
  return { keeps: lines.flatMap((l, i) => (l.state !== 'out' && !out.includes(i) ? [i + 1] : [])), check: short.check, opens: short.opens, seconds: short.seconds };
}
const FAILED = { failed: true };
const STORY = [1, 2, 7, 8, 10, 12, 13];
const PARTS = { 1: OPENING, 2: OPENING, 8: WHY, 13: OUTCOME };

test('the story is over before he stops talking: the short version ends on its outcome, and says so', () => {
  assert.deepEqual(made(answer(STORY)), FAILED, 'nobody said that it is the outcome: it stops in the middle');
  const short = made(answer(STORY, PARTS));
  assert.deepEqual([short.keeps, short.check], [STORY, 'early']);
});

test('what the opening waits for, why and what came of it are in, also when the AI left them out of its own selection', () => {
  assert.deepEqual(made(answer([1, 7, 10, 12, 18], { 2: OPENING, 8: WHY, 13: OUTCOME })).keeps.filter((n) => [2, 8, 13].includes(n)), [2, 8, 13]);
});

test('the AI goes on for a line after the outcome, and stops there: it ends on the outcome', () => {
  assert.deepEqual(made(answer([1, 2, 8, 11, 13], { 1: OPENING, 2: OPENING, 11: OUTCOME })).keeps, [1, 2, 8, 11]);
});

test('no room for all: what follows the outcome goes, never the outcome', () => {
  const short = made(answer([1, 2, 5, 7, 8, 10, 11, 14, 17, 18], PARTS), { rate: { ...RATE, seconds: 24 } });
  assert.deepEqual([short.keeps, short.check], [[1, 2, 5, 7, 8, 10, 11, 13], 'early']);
});

test('longer than he asked for, though it would do: what follows the outcome goes first', () => {
  const said = (parts) => answer([1, 2, 5, 7, 8, 10, 11, 13, 14, 17], parts);
  const [plain, short] = [made(said()), made(said(PARTS))];
  assert.deepEqual([plain.keeps, short.keeps], [[1, 2, 5, 7, 8, 10, 11, 13, 14, 17], [1, 2, 5, 7, 8, 10, 11, 13]]);
  assert.ok(plain.seconds > 32.5 && plain.seconds <= 37.5, 'over 30 seconds and a little, and still allowed');
});

test('much longer than he asked for, and still a third shorter than the full one: it ends with the story too', () => {
  assert.deepEqual(made(answer([1, 2, 5, 7, 8, 10, 11, 13, 14, 17], PARTS), { rate: { ...RATE, seconds: 20 } }).keeps, [1, 2, 5, 7, 8, 10, 11, 13]);
});

test('he tells why it happened after what came of it: both are in, and the story ends there', () => {
  const short = made(answer([1, 2, 5, 7, 10, 11, 14, 17, 18], { 1: OPENING, 2: OPENING, 10: OUTCOME, 13: WHY }));
  assert.deepEqual([short.keeps, short.check], [[1, 2, 5, 7, 10, 11, 13], 'early']);
});

test('a named question whose answer is long is not left out to make the rest fit', () => {
  const [told] = [take('a', SAID.map((s, i) => (i === 9 ? 'Kyun hua yeh sab' : s)))];
  const from = told.words.findIndex((w) => w.text === 'Budhwar'); // sentence 11, the answer: said slowly, 18 seconds more
  const more = (i) => 3 * Math.min(Math.max(i - from, 0), 6);
  const takes = [{ ...told, words: told.words.map((w, i) => ({ ...w, start: w.start + more(i), end: w.end + more(i + 1) })) }];
  const said = (parts) => made(answer([1, 2, 7, 8, 10, 13, 18], parts), { takes });
  assert.deepEqual(said({}).keeps, [1, 2, 7, 8, 13, 18], 'with nothing named it goes');
  assert.deepEqual(said({ 10: OPENING, 13: OUTCOME }).keeps, [1, 2, 7, 8, 10, 11, 13], 'named: it stays, with its answer');
});

test('a warning at the end that the AI calls part of the outcome stays, and so does an ending that fits', () => {
  assert.equal(made(answer([1, 2, 5, 7, 8, 10, 11, 14, 17], { ...PARTS, 17: OUTCOME }), { rate: { ...RATE, seconds: 24 } }).keeps.at(-1), 17);
  const fits = made(answer([1, 2, 8, 13, 18], PARTS));
  assert.deepEqual([fits.keeps, fits.check], [[1, 2, 8, 13, 18], undefined]);
});

test('no room for the parts themselves: there is no short version, never one without the outcome', () => {
  const many = Object.fromEntries(SAID.slice(0, 13).map((_, i) => [i + 1, i < 2 ? OPENING : i < 12 ? WHY : OUTCOME]));
  assert.deepEqual(made(answer([1, 8, 18], many)), FAILED);
  assert.deepEqual(made(answer([1, 5, 8, 10, 18])).keeps, [1, 5, 8, 10, 18], 'the same answer with nothing named');
});

test('an "outcome" in the first half is no ending', () => {
  assert.deepEqual(made(answer([1, 2, 5, 6, 7, 8], { 1: OPENING, 8: OUTCOME })), FAILED);
});

test('the outcome told twice: the telling that stays is the one that is kept', () => {
  const takes = [take('a', SAID.map((s, i) => (i === 11 ? 'Tab chauthe din freezer wapas chalu hua' : s)))];
  const short = made(answer(STORY, { 1: OPENING, 2: OPENING, 8: WHY }, { 12: { use: false, reason: 'repeat', sameAs: 12, part: OUTCOME } }), { takes });
  assert.deepEqual([short.keeps, short.check], [[1, 2, 7, 8, 10, 13], 'early']);
});

test('what is out of the full version does not come back because the AI calls it the outcome', () => {
  const takes = [take('a', SAID.map((s, i) => (i === 12 ? 'haan theek hai' : s)))];
  assert.deepEqual(made(answer([1, 2, 7, 8, 10], PARTS, { 13: { use: false, reason: 'aside', sameAs: null } }), { takes }), FAILED);
});

test('an opening that nothing answers is said, with the ending as it was', () => {
  const short = made(answer([1, 2, 7, 8, 10, 18], { 1: OPENING, 2: OPENING }));
  assert.deepEqual([short.keeps, short.check], [[1, 2, 7, 8, 10, 18], 'unanswered']);
});

test('a version he should look at never opens by itself', () => {
  const slow = [{ ...TALK[0], words: TALK[0].words.map((w) => ({ ...w, start: w.start * 6, end: w.end * 6 })) }];
  const rate = { ...RATE, seconds: 150 };
  assert.equal(made(answer([1, 2, 8, 13, 18], PARTS), { takes: slow, rate }).opens, true, 'more than three minutes, and nothing to look at');
  const early = made(answer(STORY, PARTS), { takes: slow, rate });
  assert.deepEqual([early.opens, early.check], [false, 'early']);
});

test('"ki kya hua hai" carries a sentence on: it asks nothing and brings no answer with it', () => {
  assert.deepEqual(['ki kya hua hai.', 'ki kitna paani gaya.', 'कि क्या हुआ है।', 'ki kya hua hai?', 'kya hua tha.', 'aur kyun hua.', 'Phir kaise hua'].map(asks), [false, false, false, true, true, true, true]);
  assert.deepEqual(made(answer([1, 2, 3, 7, 8, 12, 18])).keeps, [1, 2, 3, 7, 8, 12, 18]);
});

test('the part of a sentence is taken from the answer; a part the app does not know changes nothing else', () => {
  const sentences = [{ id: 's1', use: true, short: true, part: 'opening' }, { id: 's2', use: true, short: false, part: null }, { id: 's3', use: true, short: true, part: 'moral' }, { id: 's4', use: true, short: true }];
  assert.deepEqual(checkAnswer({ sentences }, 4).map((a) => a.part), ['opening', undefined, undefined, undefined]);
  assert.equal(checkAnswer({ sentences: sentences.map(({ short: _, ...s }) => s) }, 4)[0].part, undefined, 'without a short version there is no part of one');
});

test('the question: the story comes before the length, and the AI invents no outcome', () => {
  const { system } = meaningPrompt(firstEdit({ takes: TALK }).lines, [], 60);
  assert.match(system, /short version of about 60 seconds, between 55 and 65/);
  for (const part of [OPENING, WHY, OUTCOME]) assert.ok(system.includes(`"${part}"`), part);
  assert.match(system, /never says how it came out/);
  assert.doesNotMatch(system, /the better one of the last things he said/);
});

test('the made edit keeps what to look at, through his Short and Full and a changed line, and the page says it', () => {
  const { next } = makeFirstEdit({ pkg: placeholderPackage({ title: 'The freezer', language: 'hinglish', settings: defaultSettings() }), takes: TALK, answer: answer(STORY, PARTS), rate: RATE });
  const checked = validatePackage(withDelivery(next));
  assert.ok(checked.ok, JSON.stringify(checked.issues?.slice(0, 3)));
  const pkg = checked.value;
  assert.equal(pkg.takePlan.short.check, 'early');
  const run = (p, decision) => applyEditorCommand({ package: p }, { type: 'lines.decision', lineIds: pkg.takePlan.short.out.map((o) => o.lineId), decision, short: true }, {}).project.package;
  const short = run(pkg, 'drop');
  assert.deepEqual([short.takePlan.short.check, run(short, null).takePlan.short.check, settleMarks(pkg, pkg).takePlan.short.check], ['early', 'early', 'early']);
  const page = (check) => slipView({ before: 60, now: 60, takes: 2, versions: { open: 'full', ids: ['a'], seconds: { short: 30, full: 60 }, n: 18, of: 18, less: 11, once: 0, check }, questions: [], out: { n: 0, mine: 0, parts: 0, pauses: 0, hear: 0, ks: [] } }).toString();
  assert.ok(page('early').includes(FIRST.shortCheck.early));
  assert.ok(page('unanswered').includes(FIRST.shortCheck.unanswered));
  assert.ok(!page(undefined).includes('undefined'));
});
