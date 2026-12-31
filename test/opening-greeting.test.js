// "Skip the greeting too" on the opening that puts the result first: one command (opening.use with skipGreeting), what the openings route says about it,
// when it is refused, and one Undo. The recording is made up (opening-helpers.js).
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { TALK, openingsRoute, scriptShop, shop, spoken } from './opening-helpers.js';
import { planned } from './real-clock-helpers.js';
import { redoEditorDraft, undoEditorDraft } from '../src/content/edit-drafts.js';
import { applyEditorCommand } from '../src/content/edit-project.js';
import { openingTakes } from '../src/content/opening-context.js';
import { greetingOf } from '../src/content/opening-greeting.js';

const [FIRST, SECOND] = TALK;
const RESULT = 'yeh dekho';
const GREETED = 'meri dukaan ka hisaab roz gadbad hota tha';
/** A talk whose greeting is a sentence of its own. */
const alone = (...greetings) => [[...greetings, GREETED, ...FIRST.slice(1)], SECOND];

const skip = (v, start = RESULT) => ({ type: 'opening.use', kind: 'result', lineId: v.idOf(start), skipGreeting: true });
const said = (pkg) => spoken(pkg).map((t) => t.replace(/\.$/, ''));
/** The words of the video's plan, as he says them. */
async function heardWords(v, plan) {
  return plan.takes.flatMap(({ id, starts }) => starts.flatMap((at, i) => (at === null ? [] : [{ at, text: v.wordsByTake[id][i].text }]))).sort((a, b) => a.at - b.at).map((w) => w.text);
}
const listOf = async (v, query = '') => (await openingsRoute(v)(`?rev=${v.draft().rev}${query}`)).body.data;
const resultOf = async (v, query = '') => (await listOf(v, query)).openings.find((o) => o.key === 'result');
const rowsOf = (v) => ['content_versions', 'approvals', 'jobs', 'assets', 'edit_drafts'].map((table) => [table, v.db.all(`SELECT * FROM ${table}`).length]);
/** The draft's package changed by hand, for what no command of this test can make. */
function patched(v, change) {
  const row = JSON.parse(v.db.get('SELECT project_json FROM edit_drafts WHERE content_id = ?', v.id)?.project_json ?? 'null') ?? v.draft().project;
  v.db.run('UPDATE edit_drafts SET project_json = ? WHERE content_id = ?', JSON.stringify({ ...row, package: change(structuredClone(row.package)) }), v.id);
}
const lineWith = (v, start) => v.pkg().takePlan.lines.find((l) => l.id === v.idOf(start));
/** The list says why, the command says the same, and nothing is saved. */
async function stays(v, code, why, start = RESULT) {
  const before = v.pkg();
  const { rev } = v.draft();
  const found = await resultOf(v);
  assert.ok(found, `${code}: the result can still go first`);
  assert.equal(found.greeting.command, null, code);
  assert.match(found.greeting.why, why, code);
  assert.throws(() => v.send(skip(v, start)), (err) => err.details?.opening === code, code);
  assert.deepEqual([v.pkg(), v.draft().rev], [before, rev], `${code}: nothing changed`);
}
/** It can be left out: the list offers it and the command does it. */
async function goes(v, what) {
  const found = await resultOf(v);
  assert.equal(found.greeting.why, null, what);
  v.send(found.greeting.command);
  assert.ok(!said(v.pkg()).join(' ').startsWith('Namaste'), what);
}

test('the result goes first and the greeting is left out, in one change: the words after it stay', () => {
  const v = shop();
  const before = v.pkg();
  const { rev } = v.draft();
  v.send(skip(v));
  assert.equal(v.draft().rev, rev + 1, 'one change');
  assert.equal(v.draft().history.length, 1, 'one step of Undo');
  const lines = said(v.pkg());
  assert.equal(lines[0], 'yeh dekho poora hisaab ek minute mein ban gaya');
  assert.equal(lines[1], `Namaste dosto, ${GREETED}`, 'the sentence keeps its own text');
  assert.deepEqual(v.pkg().takePlan.wordCuts.flatMap((c) => c.ranges.map((r) => [r.firstWord, r.lastWord])), [[0, 1]], 'only the two words of the greeting are cut');

  undoEditorDraft(v.db, v.id, v.draft().rev);
  assert.deepEqual(v.pkg(), before, 'one Undo brings everything back');
  redoEditorDraft(v.db, v.id, v.draft().rev);
  assert.deepEqual([said(v.pkg()).length, v.pkg().takePlan.wordCuts.length], [lines.length, 1], 'and Redo does it again');
});

test('without the choice the greeting stays, and "Straight in" is what it was', async () => {
  const v = shop();
  v.send({ type: 'opening.use', kind: 'result', lineId: v.idOf(RESULT) });
  assert.equal(v.pkg().takePlan.wordCuts, undefined);
  const w = shop();
  w.send({ type: 'opening.use', kind: 'straight', lineId: w.idOf('namaste') });
  assert.equal(said(w.pkg())[0], `Namaste dosto, ${GREETED}`);
  assert.deepEqual(w.pkg().takePlan.wordCuts.flatMap((c) => c.ranges.map((r) => [r.firstWord, r.lastWord])), [[0, 1]]);
});

test('a greeting that is a sentence of its own leaves; two of them leave together', async () => {
  for (const greetings of [['Namaste dosto'], ['Hello dosto', 'kaise ho aap sab']]) {
    const v = shop(alone(...greetings));
    const before = v.pkg();
    const found = await resultOf(v);
    assert.equal(found.greeting.words.replace(/\.$/, ''), greetings.join('. '), 'the list names what goes');
    v.send(found.greeting.command);
    assert.deepEqual(said(v.pkg()).slice(0, 2), ['yeh dekho poora hisaab ek minute mein ban gaya', GREETED]);
    assert.equal(v.draft().history.length, 1);
    undoEditorDraft(v.db, v.id, v.draft().rev);
    assert.deepEqual(v.pkg(), before);
  }
});

test('an announcement after the greeting stays: only the greeting goes', async () => {
  const v = shop([['Namaste dosto, aaj ki video mein hisaab ka tarika dekhenge', ...FIRST.slice(1)], SECOND]);
  const found = await resultOf(v, '&plan=result&skip=1');
  assert.equal(found.greeting.words, 'Namaste dosto,');
  const heard = await heardWords(v, found.greeting.plan);
  assert.deepEqual(heard.slice(9, 13), ['aaj', 'ki', 'video', 'mein']);
});

test('no greeting, or only an announcement: there is no such choice', async () => {
  for (const first of [GREETED, `aaj ki video mein ${GREETED}`, `Doston ke saath ${GREETED}`]) {
    const v = shop([[first, ...FIRST.slice(1)], SECOND]);
    const found = await resultOf(v);
    assert.equal(found.greeting, undefined, first);
    assert.throws(() => v.send(skip(v)), (err) => err.details?.opening === 'none', first);
  }
});

test('the choice belongs to the result that goes first: no other opening takes it', async () => {
  const v = shop();
  const data = await listOf(v, `&line=${v.idOf('chai')}`);
  assert.deepEqual(data.openings.map((o) => [o.key, 'greeting' in o]), [['asis', false], ['straight', false], ['result', true], ['own', false]]);
  for (const [kind, start] of [['own', 'chai'], ['straight', 'namaste']]) assert.throws(() => v.send({ type: 'opening.use', kind, lineId: v.idOf(start), skipGreeting: true }), (err) => err.details?.opening === 'none', kind);
  assert.throws(() => v.send({ ...skip(v), skipGreeting: false }), /invalid/);
});

test('the plan he hears is the join of the video the command makes: greeting out, and where it was', async () => {
  for (const talk of [TALK, alone('Hello dosto', 'kaise ho aap sab')]) {
    const v = shop(talk);
    const found = await resultOf(v, '&plan=result&skip=1');
    const { plan, left, until, command } = found.greeting;
    assert.equal(found.plan, null, 'only the one that was asked for');
    const next = shop(talk);
    next.send({ ...command, lineId: next.idOf(RESULT) });
    const { edit } = await planned(next, next.pkg());
    assert.equal(plan.seconds, edit.seconds);
    assert.deepEqual(plan.lines.map((l) => [l.start, l.end]), edit.lines.map((l) => [l.start, l.end]));
    const draftIds = new Set(v.pkg().takePlan.lines.map((l) => l.id));
    assert.ok(plan.lines.every((l) => draftIds.has(l.id)), 'every sentence under its name in the draft');
    const words = await heardWords(v, plan);
    assert.ok(!words.some((w) => /namaste|hello|kaise/i.test(w)), words.join(' '));
    assert.deepEqual(words.slice(0, 2), ['yeh', 'dekho']);
    assert.equal(until, plan.lines.map((l) => l.start).sort((a, b) => a - b)[1], 'where the greeting was heard');
    assert.ok(left === null || (left > until && left < plan.seconds), `the place the result left: ${left}`);
  }
});

test('the sentence after a greeting is his: its first words go only when he pauses after them', () => {
  const parts = (...lines) => { const v = shop([[...lines, 'yeh dekho poora hisaab ek minute mein ban gaya', 'printer subah chalta hi nahi tha'], SECOND]); return greetingOf(v.pkg(), v.wordsByTake, v.idOf(RESULT)).words; };
  assert.equal(parts('Hello dosto', 'Namaste London film mein ek dukaan thi'), 'Hello dosto.');
  assert.equal(parts('Hello dosto', 'Namaste, London film mein ek dukaan thi'), 'Hello dosto. Namaste,');
});

test('the result that stood right after the greeting leaves no join behind', async () => {
  const v = shop([['Namaste dosto', 'yeh dekho poora hisaab ek minute mein ban gaya', 'printer subah chalta hi nahi tha', 'grahak bahar khade rehte the']]);
  const found = await resultOf(v, '&plan=result&skip=1');
  assert.equal(found.greeting.why, null);
  assert.equal(found.greeting.left, null);
  assert.ok(found.greeting.plan.seconds > 0);
});

test('hearing it makes no version, approval, job or file, and the draft stays as it is', async () => {
  const v = shop();
  const [{ rev }, rows, pkg] = [v.draft(), rowsOf(v), v.pkg()];
  await resultOf(v);
  await resultOf(v, '&plan=result&skip=1');
  assert.deepEqual([rowsOf(v), v.draft().rev, v.pkg()], [rows, rev, pkg]);
});

test('skip is asked only with the plan of the result', async () => {
  const v = shop();
  const ask = openingsRoute(v);
  for (const query of ['&skip=1', '&plan=asis&skip=1', '&plan=result&skip=yes', `&line=${v.idOf('chai')}&skip=1`]) assert.equal((await ask(`?rev=${v.draft().rev}${query}`)).status, 422, query);
  assert.equal((await ask(`?rev=${v.draft().rev}&plan=result&skip=1`)).status, 200);
});

test('a greeting he chose to keep stays: kept when he was asked, or its take chosen by him', async () => {
  const asked = shop();
  patched(asked, (pkg) => ({ ...pkg, takePlan: { ...pkg.takePlan, marks: [{ lineId: asked.idOf('namaste'), ask: 'side', kept: true }] } }));
  await stays(asked, 'locked', /chose this sentence/);

  const taken = shop();
  taken.send({ type: 'line.take', lineId: taken.idOf('namaste'), ...taken.wordsOf('namaste') });
  await stays(taken, 'locked', /chose this sentence/);
  assert.deepEqual(Object.keys(taken.pkg().takePlan.lineChoices[0]).sort(), ['end', 'lineId', 'start', 'takeId'], 'an app of before this can still read the draft');
  // a choice made before this was built is stored the same way; one whose list of choices was made again keeps it too
  patched(taken, (pkg) => ({ ...pkg, takePlan: { ...pkg.takePlan, lineChoices: [] } }));
  await stays(taken, 'locked', /chose this sentence/);

  const split = shop(alone('Namaste dosto'));
  split.send({ type: 'line.take', lineId: split.idOf('namaste'), ...split.wordsOf('namaste') });
  split.send({ type: 'point.split', sceneId: lineWith(split, 'namaste').sceneId, wordIndex: 2 });
  await stays(split, 'locked', /chose this sentence/);

  const back = shop(alone('Namaste dosto'));
  back.send({ type: 'line.decision', lineId: back.idOf('namaste'), decision: 'drop' });
  back.send({ type: 'line.decision', lineId: back.idOf('namaste'), decision: null });
  await stays(back, 'locked', /chose this sentence/);

  const other = shop();
  other.send({ type: 'line.take', lineId: other.idOf('chai'), ...other.wordsOf('chai') });
  patched(other, (pkg) => ({ ...pkg, takePlan: { ...pkg.takePlan, marks: [{ lineId: other.idOf('chai'), ask: 'side', kept: true }, { lineId: other.idOf('namaste'), ask: 'fact', facts: ['hisaab'] }] } }));
  await goes(other, 'what he chose about another sentence, or a question nobody answered, locks nothing');
});

test('an insert or a caption on the greeting words keeps them; on other words it does not', async () => {
  const insert = shop();
  const { takeId } = insert.wordsOf('namaste');
  insert.send({ type: 'insert.set', takeId, fromWord: 0, toWord: 3, look: 'text', text: 'Dukaan' });
  await stays(insert, 'insert', /over the words/);

  const caption = shop();
  const anchorOf = (v, start, from, to) => {
    const { takeId: take, firstWord } = v.wordsOf(start);
    const words = v.wordsByTake[take];
    return { sceneId: lineWith(v, start).sceneId, takeId: take, firstWord: firstWord + from, lastWord: firstWord + to, from: words[firstWord + from].start, to: words[firstWord + to].end, lead: 0, lag: 0, heard: 'x' };
  };
  const captioned = (v, anchor) => patched(v, (pkg) => ({ ...pkg, editSettings: { ...pkg.editSettings, captions: { cues: [{ id: 'cq1', start: 0.5, end: 1.2, text: 'Namaste', anchor }] } } }));
  captioned(caption, anchorOf(caption, 'namaste', 0, 1));
  await stays(caption, 'caption', /caption you made/i);

  const later = shop();
  const at = later.wordsOf('namaste');
  later.send({ type: 'insert.set', takeId: at.takeId, fromWord: 2, toWord: 5, look: 'text', text: 'Dukaan' });
  captioned(later, anchorOf(later, 'printer', 0, 1));
  await goes(later, 'after the greeting words and on another sentence');
});

test('captions with times set by hand: the opening stays, with or without the greeting', async () => {
  const v = shop();
  patched(v, (pkg) => ({ ...pkg, editSettings: { ...pkg.editSettings, captions: { cues: [{ start: 1, end: 2, text: 'by hand' }] } } }));
  assert.equal(await resultOf(v), undefined);
  assert.throws(() => v.send(skip(v)), (err) => err.details?.opening === 'captions');
});

test('a greeting sentence that answers the hook or holds a number stays', async () => {
  const answer = shop(alone('Namaste dosto'));
  const line = lineWith(answer, 'namaste');
  patched(answer, (pkg) => ({ ...pkg, hooks: pkg.hooks.map((h, i) => (i === pkg.recommendedHook ? { ...h, answerRef: { sceneId: line.sceneId, span: [0, 7] } } : h)) }));
  await stays(answer, 'answer', /answers your hook/);

  const fact = shop(alone('Namaste dosto'));
  const greeted = lineWith(fact, 'namaste');
  const counted = (text) => text.replace('Namaste dosto.', 'Namaste dosto 2019.');
  patched(fact, (pkg) => ({ ...pkg, scenes: pkg.scenes.map((s) => ({ ...s, narration: counted(s.narration) })), takePlan: { ...pkg.takePlan, lines: pkg.takePlan.lines.map((l) => (l.id === greeted.id ? { ...l, text: counted(l.text) } : l)) } }));
  await stays(fact, 'fact', /number or a date/);

  const mixed = shop([[`Namaste dosto, meri dukaan 2019, se chal rahi hai`, ...FIRST.slice(1)], SECOND]);
  await goes(mixed, 'the number stands after the greeting and stays in the video');
});

test('too little left of the greeting sentence, or nothing left to say after the result', async () => {
  const short = shop([['Namaste dosto, main Raju hoon', ...FIRST.slice(1)], SECOND]);
  await stays(short, 'short', /Too little/);

  const last = shop([['Namaste dosto', 'printer subah chalta hi nahi tha'], [SECOND[1]]]);
  last.send({ type: 'line.decision', lineId: last.idOf('printer'), decision: 'drop' });
  await stays(last, 'last', /nothing would follow/);
});

test('a script video: the greeting goes, and the hook becomes what the video says first, as before', () => {
  const change = (pkg) => ({ ...pkg, scenes: pkg.scenes.map((s) => (s.id === 'hook' ? { ...s, narration: 'Hello friends, your shop loses one hour every day. Nobody tells you where it goes.' } : s)), hooks: pkg.hooks.map((h, i) => (i ? h : { ...h, text: 'Hello friends, your shop loses one hour every day.' })) });
  const v = scriptShop(change);
  const before = v.pkg();
  v.send(skip(v, 'This small'));
  const after = v.pkg();
  assert.equal(said(after)[0], 'This small tool saved ₹300 on the first day');
  assert.equal(after.hooks[after.recommendedHook].text, 'This small tool saved ₹300 on the first day.');
  assert.deepEqual(after.takePlan.wordCuts.flatMap((c) => c.ranges.map((r) => r.lastWord - r.firstWord)), [1]);
  const plain = scriptShop(change);
  plain.send({ type: 'opening.use', kind: 'result', lineId: plain.idOf('This small') });
  assert.deepEqual(after.hooks, plain.pkg().hooks, 'what another opening does to the hook is not changed by the choice');
  undoEditorDraft(v.db, v.id, v.draft().rev);
  assert.deepEqual(v.pkg(), before);
});

test('the command alone, on a package: the same cut as through the draft', () => {
  const v = shop();
  const takeSources = openingTakes(v.db, v.id, v.pkg());
  const { project } = applyEditorCommand({ package: v.pkg() }, skip(v), { takeSources });
  v.send(skip(v));
  assert.deepEqual(project.package.takePlan.wordCuts, v.pkg().takePlan.wordCuts);
});
