// The first edit's face, the pure part (public/v5/features/edit/first.model.js), on the made-up talk of 40 sentences
// that the real engine cut and asked about: what the slip promises is what the server's own command does.
import test from 'node:test';
import assert from 'node:assert/strict';
import { screenState } from '../public/v5/features/edit/edit.data.js';
import { videoOrder } from '../public/v5/features/edit/clock.model.js';
import { buildDoc, withCuts } from '../public/v5/features/edit/doc.model.js';
import { applyEditorCommand } from '../src/content/edit-project.js';
import { BY_MODEL, BY_RULES } from '../src/content/recording-package.js';
import { planStoryJoin } from '../src/content/story-plan.js';
import { FPS, HOP } from '../src/edit/cut.js';
import { answerCommands, everythingBack, firstModel, isFirstEdit, lostMarks, tellingCommands } from '../public/v5/features/edit/first.model.js';
import { outText, slipView } from '../public/v5/features/edit/first.view.js';
import { countOf } from '../public/v5/features/edit/doc.view.js';
import { ANSWER, TAKES, editorTakes, firstPackage, takesAnswer } from './v5-edit-first-fixture.js';
import { freshDb, settingsFor } from './helpers.js';
import { take } from './first-edit-helpers.js';

/** The screen's reading of a package: { doc, model, s }. */
function screen(pkg, takes = TAKES) {
  const s = screenState({ detail: { item: { id: 'c1' } }, editor: { rev: 1, takes: editorTakes(takes), project: { package: pkg } }, takes: takesAnswer(takes) });
  const doc = buildDoc({ pkg: s.pkg, take: s.take, rules: s.rules });
  const { roll } = s.take;
  const wordsOf = roll ? roll.toWords : (_, a, b) => Array.from({ length: b - a + 1 }, (__, i) => a + i);
  return { s, doc, model: firstModel({ doc, plan: s.pkg.takePlan, rate: { rules: s.rules, speed: s.speed }, wordsOf }) };
}
const wordsBy = Object.fromEntries(TAKES.map((t) => [t.id, t.words]));
const run = (pkg, commands) => commands.reduce((p, c) => applyEditorCommand({ package: p }, c, { takeWords: wordsBy[c.takeId] }).project.package, pkg);
const PKG = firstPackage();
const near = (a, b, by, what) => assert.ok(Math.abs(a - b) <= by, `${what}: ${a.toFixed(2)} and ${b.toFixed(2)}`);

test('a first edit is told by who made the plan, in the words the server stores', () => {
  assert.ok(isFirstEdit({ by: BY_RULES }) && isFirstEdit({ by: BY_MODEL }));
  assert.equal(screen({ ...PKG, takePlan: { ...PKG.takePlan, by: 'lines: the best telling' } }).model, null, 'any other edit has no slip');
});

test('the slip: how long it was, how long it is, and two questions in their order', () => {
  const { model } = screen(PKG);
  assert.equal(model.takes, 3);
  assert.equal(model.byRules, false);
  assert.ok(model.before > model.now);
  assert.deepEqual(model.questions.map((q) => [q.kind, q.n]), [['again', 10], ['side', 7]], 'the fact waits: two at a time');
  assert.equal(model.questions[0].numbers, true);
  for (const q of model.questions) assert.ok(q.left < model.now && q.hear > 0);
  assert.deepEqual(Object.values(model.asks).filter((k) => k === 'fact').length, 1);
});

test('what a press promises is what the server cuts: the same lines, the same length', () => {
  let pkg = PKG;
  for (const kind of ['again', 'side', 'fact']) {
    const { model } = screen(pkg);
    const q = model.questions[0];
    assert.equal(q.kind, kind);
    pkg = run(pkg, answerCommands({ drop: q.ids }));
    const after = screen(pkg).model;
    near(after.now, q.left, 1e-6, `after ${kind}`);
    assert.deepEqual(pkg.takePlan.lines.filter((l) => l.status === 'dropped' && q.ids.includes(l.id)).length, q.n);
  }
  const { model } = screen(pkg);
  assert.deepEqual(model.questions, []);
  assert.equal(model.out.n, 21);
});

test('a fact said only once is asked alone, with the fact', () => {
  const pkg = run(PKG, screen(PKG).model.questions.flatMap((q) => answerCommands({ drop: q.ids })));
  const [q] = screen(pkg).model.questions;
  assert.equal(q.kind, 'fact');
  assert.deepEqual(q.facts, ['28', 'September']);
  assert.match(q.text, /garden shop/);
  assert.deepEqual(screen(run(pkg, answerCommands({ keep: q.ids }))).model.questions, [], 'kept: not asked again');
});

test('what he keeps while listening is asked no more and stays in; both go in one request', () => {
  const [q] = screen(PKG).model.questions;
  const commands = answerCommands({ drop: q.ids.slice(2), keep: q.ids.slice(0, 2) });
  assert.deepEqual(commands.map((c) => [c.type, c.lineIds.length, c.decision]), [['lines.decision', 8, 'drop'], ['lines.decision', 2, null]]);
  const { model, doc } = screen(run(PKG, commands));
  assert.ok(!model.questions.some((x) => x.kind === 'again'));
  assert.ok(q.ids.slice(0, 2).every((id) => doc.lines.find((l) => l.id === id).kind === 'kept'));
});

test('the sentence about numbers goes as soon as he cut something else himself', () => {
  const mine = PKG.takePlan.lines.find((l) => /finger into/.test(l.text)).id;
  const { model } = screen(run(PKG, [{ type: 'line.decision', lineId: mine, decision: 'drop' }]));
  assert.equal(model.questions[0].numbers, false);
  const fact = PKG.takePlan.marks.find((m) => m.ask === 'fact').lineId;
  assert.equal(screen(run(PKG, answerCommands({ drop: [fact] }))).model.questions[0].numbers, false);
});

test('scissor lines: one per place, each cut line with its reason', () => {
  const { model } = screen(PKG);
  assert.equal(model.out.n, 3);
  assert.deepEqual(model.scissors.map((x) => x.lines.map((l) => l.why)), [['again'], ['again'], ['broke']]);
  const side = screen(run(PKG, answerCommands({ drop: model.questions[1].ids }))).model;
  assert.ok(side.scissors.some((x) => x.n === 2 && x.lines[0].why === 'side' && x.lines[1].why === 'again'), 'neighbours stand in one place');
  const mine = PKG.takePlan.lines.find((l) => /finger into/.test(l.text)).id;
  assert.ok(screen(run(PKG, [{ type: 'line.decision', lineId: mine, decision: 'drop' }])).model.scissors.some((x) => x.lines.some((l) => l.id === mine && l.why === 'you')));
});

test('only the last sentence of the video is never promised: the server would refuse the whole press', () => {
  const kept = (pkg) => pkg.takePlan.lines.filter((l) => l.status === 'kept');
  const asked = PKG.takePlan.marks.map((m) => m.lineId);
  const alone = { ...PKG, takePlan: { ...PKG.takePlan, marks: PKG.takePlan.marks.map(({ like: _like, ...m }) => m) } }; // no line to compare with: asked all the same
  let pkg = run(alone, kept(PKG).filter((l) => !asked.includes(l.id)).map((l) => ({ type: 'line.decision', lineId: l.id, decision: 'drop' })));
  assert.ok(kept(pkg).length > 1);
  for (const kind of ['again', 'side', 'fact']) {
    const q = screen(pkg).model.questions.find((x) => x.kind === kind);
    if (q) pkg = run(pkg, answerCommands({ drop: q.ids })); // throws when the server refuses
  }
  assert.equal(kept(pkg).length, 1, 'every other one was asked about, also where it was the only one of its point');
});

test('three tellings of one sentence: which one stands, and another one in its place', () => {
  const { model, doc } = screen(PKG);
  const [k, t] = Object.entries(model.tellings).find(([, x]) => x.n === 3);
  assert.equal(t.at, 3);
  assert.deepEqual(t.others.map((o) => o.n), [1, 2]);
  assert.match(t.others[0].text, /^Most people/);
  const pkg = run(PKG, tellingCommands(doc, doc.lines[k], t.others[0]));
  const next = screen(pkg);
  const line = next.doc.lines.find((l) => l.id === doc.lines[k].id);
  assert.equal(line?.kind, 'kept', 'the sentence is still on the screen');
  assert.deepEqual([next.model.tellings[line.k].at, next.model.tellings[line.k].n], [1, 3]);
  const before = next.doc.lines.slice(0, line.k).filter((l) => l.kind === 'kept').at(-1);
  assert.match(before.words.map((i) => next.doc.words[i].text).join(' '), /balcony|loud/, 'it stands where the sentence stood');
});

test('what is out: lines, parts of lines and long pauses, together the number on the tab Cuts', () => {
  const sum = ({ doc, model }) => { assert.equal(model.out.n + model.out.parts + model.out.pauses, countOf(doc, 'cuts', model)); return model.out; };
  const first = sum(screen(PKG));
  assert.ok(first.n === 3 && first.pauses > 0 && first.parts === 0);
  const after = run(PKG, answerCommands({ drop: screen(PKG).model.questions[0].ids }));
  assert.equal(sum(screen(after)).n, 13);
  const { s, doc } = screen(PKG);
  const cut = withCuts(doc, [{ firstWord: doc.lines.find((l) => l.kind === 'kept').words[1], lastWord: doc.lines.find((l) => l.kind === 'kept').words[2] }]);
  const own = firstModel({ doc: cut, plan: s.pkg.takePlan, rate: { rules: s.rules, speed: s.speed }, wordsOf: s.take.roll.toWords });
  assert.equal(sum({ doc: cut, model: own }).parts, 1, 'words he cut inside a line');
});

test('what he cut himself is named as his, and what the app cut can be heard: only that', () => {
  const first = screen(PKG).model.out;
  assert.deepEqual([first.n, first.mine, first.ks.length], [3, 0, 3]);
  const his = screen(PKG).doc.lines.filter((l) => l.kind === 'kept' && !screen(PKG).model.asks[l.k]).slice(0, 2);
  const { model } = screen(run(PKG, answerCommands({ drop: his.map((l) => l.id) })));
  assert.deepEqual([model.out.n, model.out.mine], [5, 2]);
  assert.deepEqual([model.out.ks, model.out.hear], [first.ks, first.hear], 'the length beside it is the one of the lines it plays');
  const alone = { ...model, questions: [], out: { ...model.out, n: 2, mine: 2, ks: [], hear: 0 } };
  assert.doesNotMatch(String(slipView(alone, { hear: 'on' })), /Hear what I cut/, 'nothing of the app is out: nothing to hear');
  assert.match(String(slipView({ ...model, questions: [] }, { hear: 'on' })), /5 lines \(2 cut by you\)/);
});

test('what is out, in words: only what there is, one or many', () => {
  const say = (n, parts, pauses, all, mine = 0) => outText({ n, mine, parts, pauses }, all);
  assert.equal(say(11, 0, 18, true, 4), '11 lines (4 cut by you) and 18 long pauses are out in all.');
  assert.equal(say(2, 0, 0, false, 2), '2 lines (cut by you) are out.');
  assert.equal(say(11, 0, 18, true), '11 lines and 18 long pauses are out in all.');
  assert.equal(say(11, 2, 18, true), '11 lines, 2 parts of lines and 18 long pauses are out in all.');
  assert.equal(say(3, 0, 0), '3 lines are out.');
  assert.equal(say(0, 0, 18), '18 long pauses are out.');
  assert.equal(say(1, 0, 0), '1 line is out.');
  assert.equal(say(0, 0, 1, true), '1 long pause is out in all.');
  assert.equal(say(1, 1, 1), '1 line, 1 part of a line and 1 long pause are out.');
  assert.equal(say(0, 0, 0), '');
});

test('the length before is the talk as it was said, long pauses too', () => {
  const { doc, model } = screen(PKG);
  const pauses = doc.pauses.reduce((n, p) => n + p.saved, 0);
  assert.ok(pauses > 5 && model.before - model.now > pauses, `${model.before} ${model.now} ${pauses}`);
});

test('start from everything I said: nothing is out and nothing is asked', () => {
  const pkg = run(run(PKG, answerCommands({ drop: screen(PKG).model.questions[0].ids })), everythingBack(PKG.takePlan));
  assert.deepEqual(screen(run(pkg, everythingBack(pkg.takePlan))).model.questions, []);
  const all = screen(run(pkg, everythingBack(pkg.takePlan))).model;
  assert.equal(all.out.n, 0);
  assert.ok(all.now > screen(PKG).model.now && all.now < all.before, 'the whole talk, only its long pauses are out');
  assert.equal(all.out.parts, 0);
});

test('one take: said so when something was cut or asked, today\'s screen when nothing was', () => {
  const one = TAKES.slice(0, 1);
  const n = 12;
  const asked = screen(firstPackage({ takes: one, answer: ANSWER.slice(0, n) }), one).model;
  assert.equal(asked.takes, 1);
  assert.equal(asked.questions[0].kind, 'again');
  const clean = [take('t1', ['Third you must look at the light', 'In winter they need water only once a week', 'Write the day on a small piece of tape'])];
  assert.equal(screen(firstPackage({ takes: clean, answer: Array(3).fill({ use: true, reason: null, sameAs: null }) }), clean).model, null);
});

test('rules only, nothing found, and a video over three minutes', () => {
  const rules = screen(firstPackage({ answer: null })).model;
  assert.equal(rules.byRules, true);
  assert.deepEqual(rules.questions.map((q) => q.ids.length), [1], 'one line is nearly said again: that is asked without the AI too');
  const asked = (how) => String(slipView(rules, how)).replace(/<svg.*?<\/svg>/g, '');
  assert.match(asked({ hear: 'on' }), /<b>1 line says nearly the same\.<\/b>/, 'the rules only heard that it is near');
  const black = (markup) => [...markup.matchAll(/class="btn k" data-first="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual([black(asked({ hear: 'on' })), black(asked({ hear: 'none' }))], [['hear:again'], ['cut:again']], 'so he hears it first');
  const plan = { ...PKG.takePlan, cuts: undefined, marks: undefined, lines: PKG.takePlan.lines.map((l) => ({ ...l, status: 'kept' })) };
  const same = screen({ ...PKG, takePlan: plan });
  assert.equal(same.model.nothing, false, 'long pauses are out: that is not nothing');
  const calm = firstModel({ doc: { ...same.doc, pauses: [] }, plan: same.s.pkg.takePlan, rate: { rules: same.s.rules, speed: 1 }, wordsOf: same.s.take.roll.toWords });
  assert.equal(calm.nothing, true);
  const { doc, s } = screen(PKG);
  const slow = { ...doc, words: doc.words.map((w) => ({ ...w, start: w.start * 3, end: w.end * 3 })) };
  const long = firstModel({ doc: slow, plan: s.pkg.takePlan, rate: { rules: { long: 99, keep: 1 }, speed: 1 }, wordsOf: s.take.roll.toWords });
  assert.equal(long.over, Math.ceil(long.now - 180));
  assert.equal(screen(PKG).model.over, 0);
});

test('the question about two alike sentences goes when he cuts the other one himself, and comes back with it', () => {
  const pkg = firstPackage({ answer: null });
  const { questions: [q], asks } = screen(pkg).model;
  const mark = pkg.takePlan.marks.find((m) => m.lineId === q.ids[0]);
  const cut = run(pkg, answerCommands({ drop: [mark.like] }));
  const after = screen(cut).model;
  assert.deepEqual([Object.values(asks), after.questions, after.asks], [['again'], [], {}], 'nothing in his video says nearly the same any more');
  assert.doesNotMatch(String(slipView(after)), /nearly the same/);
  const back = run(cut, [{ type: 'lines.decision', lineIds: [mark.like], decision: null }]);
  assert.deepEqual(screen(back).model.questions.map((x) => x.ids), [q.ids]);
});

test('the length with a line nobody understood kept counts that line, also in the order of the video', () => {
  const { doc, s } = screen(PKG);
  const out = doc.lines.find((l) => l.kind !== 'kept' && l.id);
  const asked = { ...doc, lines: doc.lines.map((l) => (l === out ? { ...l, missed: 'open' } : l)) };
  const plan = s.pkg.takePlan;
  const { now, questions } = firstModel({ doc: asked, plan, rate: { rules: s.rules, speed: 1, order: videoOrder(doc, plan) }, wordsOf: s.take.roll.toWords });
  const said = doc.words[out.words.at(-1)].end - doc.words[out.words[0]].start;
  assert.ok(questions.find((q) => q.kind === 'unheard').left > now + said / 2, 'keeping it makes the video longer');
});

test('a mark whose line changed elsewhere is counted; one he answered is not', () => {
  const { takePlan } = PKG;
  assert.equal(lostMarks(takePlan, { ...takePlan, marks: takePlan.marks.slice(2) }), 2);
  const kept = run(PKG, answerCommands({ keep: [takePlan.marks[0].lineId] })).takePlan;
  assert.equal(lostMarks(takePlan, kept), 0);
  assert.equal(lostMarks(kept, { ...kept, marks: kept.marks.slice(1) }), 0);
});

test('another opening gives the asked lines new names: they are still asked, none is counted', () => {
  const { takePlan } = PKG;
  const asked = takePlan.marks.map((m) => m.lineId);
  const rename = (id) => (asked.includes(id) ? `new:${id}` : id);
  const moved = { ...takePlan, lines: takePlan.lines.map((l) => ({ ...l, id: rename(l.id) })), marks: takePlan.marks.map((m) => ({ ...m, lineId: rename(m.lineId) })) };
  assert.equal(lostMarks(takePlan, moved), 0);
  assert.equal(lostMarks(takePlan, { ...moved, marks: moved.marks.slice(1) }), 1);
});

test('an asked line that got another telling is still asked: it is not counted', () => {
  const { takePlan } = PKG;
  const [{ lineId }] = takePlan.marks;
  const told = { ...takePlan, lines: takePlan.lines.map((l) => (l.id === lineId ? { ...l, start: l.start + 30, end: l.end + 30 } : l)) };
  assert.equal(lostMarks(takePlan, told), 0);
});

test('the lengths are the join\'s own within a second in thirty', async () => {
  const level = (words) => (seconds) => Array.from({ length: Math.ceil(seconds / HOP) }, (_, i) => (words.some((w) => i * HOP >= w.start && i * HOP < w.end) ? -20 : -80));
  const rows = Object.fromEntries(TAKES.map((t) => [t.id, { id: t.id, path: t.id, original_name: t.id, meta: {} }]));
  const db = freshDb();
  const length = async (pkg) => {
    const { edit } = await planStoryJoin({ db, settings: settingsFor(db), pkg, takeRows: rows, transcriptOf: (t) => ({ words: wordsBy[t.id] }), shiftOf: async () => 0,
      levelsOf: async (id) => level(wordsBy[id])(wordsBy[id].at(-1).end + 0.5) });
    return edit.segments.reduce((sum, x) => sum + x.frames, 0) / FPS;
  };
  const { model } = screen(PKG);
  near(await length(PKG), model.now, model.now / 30, 'as it opens');
  near(await length(run(PKG, answerCommands({ drop: model.questions[0].ids }))), model.questions[0].left, model.questions[0].left / 30, 'after the repeats');
});
