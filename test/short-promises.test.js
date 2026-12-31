// What a sentence makes a stranger wait for, and the sentences that answer it (ask-meaning.js `answered_by`): the short version holds one of them for each,
// or says which one to look at (src/edit/short-version.js). And the question that turns the story from what happened to why stays. Made-up words only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultSettings } from './helpers.js';
import { firstEdit } from '../src/edit/first-edit.js';
import { checkAnswer, meaningPrompt } from '../src/edit/ask-meaning.js';
import { shortVersion } from '../src/edit/short-version.js';
import { makeFirstEdit } from '../src/content/first-edit-make.js';
import { placeholderPackage } from '../src/content/recording-package.js';
import { validatePackage } from '../src/content/package-schema.js';
import { withDelivery } from '../src/content/delivery.js';
import { applyEditorCommand } from '../src/content/edit-project.js';
import { settleMarks } from '../src/content/story-plan.js';
import { slipView } from '../public/v5/features/edit/first.view.js';
import { FIRST } from '../public/v5/strings/en.first.js';
import { take } from './first-edit-helpers.js';

/** Two things are open: when somebody noticed (2, answered at 12) and what became of the parcel (5, answered at 10 and 11). */
const SAID = [
  'Courier wale ne mera parcel galat gaon bhej diya', // 1
  'Aur das din tak kisi ko khabar nahi hui',
  'Company har mahine naye raaste aazmati hai', // 3
  'Us din ek naya driver gaadi chala raha tha',
  'Usne parcel band dukaan ke bahar rakh diya', // 5
  'Register mein likha ki saamaan mil gaya',
  'To yeh sab aakhir kyun hua', // 7: from what happened to why
  'Driver ko bola tha ki har dabbe ka photo lena',
  'Lekin naam milane ki baat likhi nahi thi', // 9
  'Dukaandaar ne woh dabba kachre mein daal diya tha',
  'Phir mera saamaan kabhi wapas nahi aaya', // 11
  'Daftar ko pandrah tareekh ko pata chala',
  'Waise aajkal sab log online cheezein mangaate hain', // 13
  'Sadak bhi din mein bahut bhari rehti hai',
  'Har cheez dhyan se karni chahiye sabko', // 15
  'Hamein samajhdari se chalna chahiye',
];
const TALK = [take('a', SAID)];
const RATE = Object.freeze({ seconds: 30, pause: 1, speed: 1 });
const PARTS = { 1: 'opening', 2: 'opening', 8: 'why', 9: 'why' };
const LINKS = { 1: [10, 11], 2: [12], 5: [10, 11] };
const used = { use: true, reason: null, sameAs: null };
/** The AI's checked answer: the places (from 1) of its short version, the parts it named, and what answers what. */
const answer = (short, { parts = PARTS, links = LINKS, more = {} } = {}) => SAID.map((_, i) => ({
  ...used, short: short.includes(i + 1), ...(parts[i + 1] ? { part: parts[i + 1] } : {}), ...(links[i + 1] ? { answers: links[i + 1].map((n) => n - 1) } : {}), ...more[i + 1],
}));
function made(said, { takes = TALK, rate = RATE } = {}) {
  const { lines, groups } = firstEdit({ takes, answer: said });
  const short = shortVersion({ takes, lines, groups, answer: said, rate });
  if (!short || short.failed) return short;
  const out = short.out.map((o) => o.at);
  return { keeps: lines.flatMap((l, i) => (l.state !== 'out' && !out.includes(i) ? [i + 1] : [])), check: short.check, at: short.at === undefined ? undefined : short.at + 1, opens: short.opens, seconds: short.seconds };
}
const COMPLETE = [1, 2, 5, 7, 8, 9, 10, 12];

test('two questions, two answers: a complete short version has nothing to look at, though it ends before his last lines', () => {
  const short = made(answer(COMPLETE));
  assert.deepEqual([short.keeps, short.check, short.at], [COMPLETE, undefined, undefined]);
});

test('the date is missing: its line comes in; the fate of the parcel alone does not answer it', () => {
  const short = made(answer([1, 2, 5, 7, 8, 9, 10, 16]));
  assert.ok(short.keeps.includes(12), short.keeps.join(' '));
  assert.equal(short.check, undefined);
});

test('what became of it is missing: one of the lines that tell it comes in, the date alone does not answer it', () => {
  const short = made(answer([1, 2, 5, 7, 8, 9, 12, 16]));
  assert.deepEqual([short.keeps.includes(10), short.keeps.includes(11), short.check], [true, false, undefined], 'one telling is enough: the first the AI named');
  assert.deepEqual(made(answer([1, 2, 5, 7, 8, 9, 11, 12])).keeps.filter((n) => n === 10 || n === 11), [11], 'the one the AI chose itself is as good');
});

test('he never says it: that is said, with the line that asks for it, and nothing is made up', () => {
  const short = made(answer([1, 2, 5, 7, 8, 9, 10, 16], { links: { ...LINKS, 2: [] } }));
  assert.deepEqual([short.check, short.at], ['unanswered', 2]);
});

test('a line he said before the question is no answer to it, whatever the AI links', () => {
  const short = made(answer([1, 2, 5, 7, 8, 9, 10, 16], { links: { ...LINKS, 2: [1] } }));
  assert.deepEqual([short.check, short.at], ['unanswered', 2]);
});

test('the only answer is a line that is out of the full version: it does not come back, and the open question is named', () => {
  const takes = [take('a', SAID.map((s, i) => (i === 11 ? 'haan theek hai' : s)))];
  const short = made(answer([1, 2, 5, 7, 8, 9, 10, 16], { more: { 12: { use: false, reason: 'aside', sameAs: null } } }), { takes });
  assert.deepEqual([short.keeps.includes(12), short.check, short.at], [false, 'unanswered', 2]);
});

test('the answer is out because another line says it again: that line is the answer', () => {
  const takes = [take('a', SAID.map((s, i) => (i === 10 ? SAID[11] : s)))];
  const short = made(answer([1, 2, 5, 7, 8, 9, 10, 16], { links: { ...LINKS, 2: [11] }, more: { 11: { use: false, reason: 'repeat', sameAs: 11 } } }), { takes });
  assert.ok(!short.keeps.includes(11));
  assert.deepEqual([short.keeps.includes(12), short.check], [true, undefined]);
});

test('no room for the answer: the version is still shown, and names the line that is left out', () => {
  const slow = [{ ...TALK[0], words: TALK[0].words.map((w, i, all) => { const from = all.findIndex((x) => x.text === 'Daftar'), k = Math.min(Math.max(i - from, 0), 7); return { ...w, start: w.start + 9 * k, end: w.end + 9 * Math.min(Math.max(i + 1 - from, 0), 7) }; }) }];
  const short = made(answer([1, 2, 5, 8, 9, 10, 16]), { takes: slow });
  assert.deepEqual([short.keeps.includes(12), short.check, short.at], [false, 'left', 12]);
});

test('a lesson with one answer needs one answer; no date and no second one is asked for', () => {
  const short = made(answer([1, 5, 8, 9, 11], { parts: { 1: 'opening', 11: 'outcome' }, links: { 1: [11] } }));
  assert.deepEqual([short.keeps, short.check], [[1, 5, 8, 9, 11], undefined]);
});

test('a warning the AI calls part of the outcome stays, also after the answers', () => {
  const short = made(answer([1, 2, 5, 8, 9, 10, 12], { parts: { ...PARTS, 15: 'outcome' } }));
  assert.deepEqual([short.keeps.includes(15), short.check], [true, undefined]);
});

test('an opening without a link is not known to be answered: the old notes stay', () => {
  const { 2: _date, ...some } = LINKS;
  const short = made(answer(COMPLETE, { links: some }));
  assert.deepEqual([short.keeps, short.check], [COMPLETE, 'early'], 'and what the AI chose after the answer stays');
  assert.equal(made(answer([1, 2, 5, 7, 8, 9, 14, 16], { links: {} })).check, 'unanswered');
});

test('the AI named nothing: the app cannot tell, says so, and it opens as before', () => {
  const plain = answer([1, 2, 5, 8, 9, 10, 12, 16], { parts: {}, links: {} });
  assert.equal(made(plain).check, 'unknown');
  const slow = [{ ...TALK[0], words: TALK[0].words.map((w) => ({ ...w, start: w.start * 6, end: w.end * 6 })) }];
  assert.deepEqual([made(plain, { takes: slow, rate: { ...RATE, seconds: 150 } }).opens, made(plain, { takes: slow, rate: { ...RATE, seconds: 150 } }).check], [true, 'unknown']);
});

test('"why did it happen" right before the reason comes in while there is room, a question that only leads on does not', () => {
  const without = COMPLETE.filter((n) => n !== 7);
  assert.deepEqual(made(answer(without)).keeps, COMPLETE);
  const seconds = made(answer(COMPLETE)).seconds;
  assert.deepEqual(made(answer(without), { rate: { ...RATE, seconds: (seconds - 0.5) / 1.25 } }).keeps, without, 'no room');
  const leads = [take('a', SAID.map((s, i) => (i === 6 ? 'To phir woh kya karta hai' : s)))];
  assert.deepEqual(made(answer(without), { takes: leads }).keeps, without);
  const because = [take('a', SAID.map((s, i) => (i === 6 ? 'Kyunki sab jaldi mein the us din' : s)))];
  assert.deepEqual(made(answer(without), { takes: because }).keeps, without, '"kyunki" is a reason, no question');
});

test('the links are read from the answer; what is wrong in them changes nothing else', () => {
  const row = (n, more = {}) => ({ id: `s${n}`, use: true, short: true, ...more });
  const read = (first) => checkAnswer({ sentences: [row(1, first), row(2), row(3)] }, 3)?.map((a) => a.answers);
  assert.deepEqual(read({ answered_by: ['s3', 's2'] }), [[2, 1], undefined, undefined], 'the best one first, as the AI said it');
  assert.deepEqual(read({ answered_by: [] })[0], []);
  assert.deepEqual(read({ answered_by: ['s3', 's9', 's1', 's3'] })[0], [2], 'an unknown sentence, itself and a second time are no answers');
  assert.equal(read({ answered_by: ['s9'] })[0], undefined, 'nothing it named exists: nothing is known, which is not "never answered"');
  for (const wrong of ['s3', 4, [5], { id: 's3' }, null]) assert.deepEqual(read({ answered_by: wrong }), [undefined, undefined, undefined], JSON.stringify(wrong));
  assert.equal(checkAnswer({ sentences: [{ id: 's1', use: true, answered_by: ['s2'] }, { id: 's2', use: true }] }, 2)[0].answers, undefined, 'without a short version there is nothing to link');
});

test('the question asks for the links, keeps the "why" and allows one thing to do at the end', () => {
  const { system } = meaningPrompt(firstEdit({ takes: TALK }).lines, [], 60);
  assert.match(system, /"answered_by":\["s\d+"/);
  assert.match(system, /"answered_by" .* each of them enough by itself/);
  assert.match(system, /never the one that turns from what happened to why/);
  assert.match(system, /one thing the viewer can do/);
});

test('the made edit keeps the note and its line, through Short and Full; it goes when he puts a line back, and its line when the words change', () => {
  const said = answer([1, 2, 5, 7, 8, 9, 10, 16], { links: { ...LINKS, 2: [] } });
  const { next } = makeFirstEdit({ pkg: placeholderPackage({ title: 'The parcel', language: 'hinglish', settings: defaultSettings() }), takes: TALK, answer: said, rate: RATE });
  const checked = validatePackage(withDelivery(next));
  assert.ok(checked.ok, JSON.stringify(checked.issues?.slice(0, 3)));
  const pkg = checked.value, { short } = pkg.takePlan;
  assert.equal(short.check, 'unanswered');
  assert.equal(pkg.takePlan.lines.find((l) => l.id === short.at)?.text.replace(/\.$/, ''), SAID[1]);
  const run = (p, lineIds, decision, forShort) => applyEditorCommand({ package: p }, { type: 'lines.decision', lineIds, decision, ...(forShort ? { short: true } : {}) }, {}).project.package;
  const all = short.out.map((o) => o.lineId), cut = run(pkg, all, 'drop', true);
  for (const p of [cut, run(cut, all, null, true), settleMarks(pkg, pkg)]) assert.deepEqual([p.takePlan.short.check, p.takePlan.short.at], ['unanswered', short.at]);
  const back = run(cut, [all.at(-1)], null).takePlan.short;
  assert.deepEqual([back.check, back.at], [undefined, undefined], 'he looked himself');
  const gone = run(cut, [short.at], 'drop').takePlan.short;
  assert.deepEqual([gone.check, gone.at], [undefined, undefined], 'the line that asks is out: nothing waits');
  const left = { ...cut, takePlan: { ...cut.takePlan, short: { ...cut.takePlan.short, check: 'left', at: all[0] } } };
  assert.equal(run(left, [all[0]], 'drop').takePlan.short.check, 'left', 'the answer is out of both: what asks still waits');
  const other = { ...pkg, takePlan: { ...pkg.takePlan, lines: pkg.takePlan.lines.map((l) => (l.id === short.at ? { ...l, text: 'Kuch aur' } : l)) } };
  const settled = settleMarks(pkg, other).takePlan.short;
  assert.deepEqual([settled.check, settled.at], ['unanswered', undefined], 'the note stays, without a line to go to');
});

test('the page says what to check, and goes to the line', () => {
  const page = (more) => slipView({ before: 60, now: 60, takes: 2, versions: { open: 'full', ids: ['a'], seconds: { short: 30, full: 60 }, n: 18, of: 18, less: 11, once: 0, ...more }, questions: [], out: { n: 0, mine: 0, parts: 0, pauses: 0, hear: 0, ks: [] } }).toString();
  for (const check of ['early', 'unanswered', 'left', 'unknown']) {
    assert.match(FIRST.shortCheck[check], /^Check the ending: /);
    assert.ok(page({ check, at: 'ln_7' }).includes(FIRST.shortCheck[check]), check);
  }
  assert.match(page({ check: 'left', at: 'ln_7' }), /data-first="see:ln_7"[^>]*>Show the line</);
  assert.doesNotMatch(page({ check: 'early' }), /data-first="see:/);
  assert.doesNotMatch(page({}), /undefined|see:|Check the ending/);
});
