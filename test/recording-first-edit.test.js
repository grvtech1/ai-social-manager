// The package of a first edit (recording-package.js packageFromTakes): every sentence of all takes is a line pinned to
// its own take, the ones that are out are dropped, the asked ones carry a mark, and every point keeps a line that is
// neither. Made-up sentences only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultSettings } from './helpers.js';
import { packageFromTakes, placeholderPackage } from '../src/content/recording-package.js';
import { validatePackage } from '../src/content/package-schema.js';
import { withDelivery } from '../src/content/delivery.js';
import { applyEditorCommand, createEditProject } from '../src/content/edit-project.js';
import { firstEdit } from '../src/edit/first-edit.js';
import { contentChecks } from '../src/qc/checks.js';
import { settleMarks } from '../src/content/story-plan.js';
import { missed, take } from './first-edit-helpers.js';

const settings = Object.freeze(defaultSettings());
const placeholder = () => placeholderPackage({ title: 'My recording', language: 'hinglish', settings });
const keep = { use: true, reason: null, sameAs: null };
const no = (reason, sameAs = null) => ({ use: false, reason, sameAs });

const HELLO = 'aaj dukaan ke ek kaam ki baat';
const BILL = 'dukaan ka invoice printer se nikalta hai';
const CARE = 'रोज़ सुबह दुकान खोलकर printer साफ़ करो';
const MONEY = 'grahak ko paisa wapas turant milta';
const ASIDE = 'yeh Paytm wala camera theek hai na';
const END = 'agle hafte phir milenge dosto';

/** The package of the first edit of these takes, checked as a saved version is. */
function built(takes, answer = null) {
  const edit = firstEdit({ takes, answer });
  const pkg = packageFromTakes(placeholder(), { takes, edit });
  const check = validatePackage(withDelivery(pkg));
  assert.ok(check.ok, JSON.stringify(check.issues?.slice(0, 5)));
  return { edit, pkg: check.value, plan: check.value.takePlan };
}
const byText = (plan, text) => plan.lines.filter((l) => l.text === `${text}.`);
const narration = (pkg) => pkg.scenes.map((s) => s.narration).join(' ');

test('every sentence of both takes is a line pinned to where it was said; the ones that are out are dropped', () => {
  const takes = [take('a', [HELLO, BILL]), take('b', [BILL, CARE, MONEY])];
  const { pkg, plan } = built(takes);
  assert.equal(plan.lines.length, 5);
  assert.equal(narration(pkg), [HELLO, BILL, BILL, CARE, MONEY].map((s) => `${s}.`).join(' '));
  assert.deepEqual(plan.lines.map((l) => [l.status, l.takeId]), [['kept', 'a'], ['dropped', 'a'], ['kept', 'b'], ['kept', 'b'], ['kept', 'b']]);
  assert.equal(plan.lines[1].decision, 'drop');
  assert.deepEqual(plan.lineChoices.map((c) => c.takeId), ['a', 'a', 'b', 'b', 'b']);
  assert.ok(!plan.pieces.some((p) => p.lineIds.includes(plan.lines[1].id)), 'no piece plays the dropped line');
  assert.equal(plan.marks, undefined);
  assert.equal(plan.by, 'first edit: simple rules');
});

test('what nobody understood is a line at its place in the text: out of the video at first, and asked about', () => {
  const takes = [take('a', [missed(14), HELLO, BILL]), take('b', [CARE, missed(2), MONEY])];
  const { pkg, plan } = built(takes);
  assert.equal(narration(pkg), ['(not understood)', HELLO, BILL, CARE, '(not understood)', MONEY].map((s) => `${s}.`).join(' '));
  assert.deepEqual(plan.lines.map((l) => l.status), ['dropped', 'kept', 'kept', 'kept', 'dropped', 'kept']);
  const [first, second] = byText(plan, '(not understood)');
  assert.deepEqual(plan.marks, [{ lineId: first.id, ask: 'unheard' }, { lineId: second.id, ask: 'unheard' }]);
  assert.equal(plan.cuts, undefined, 'the app did not decide that it goes');
  assert.deepEqual([first.takeId, first.start, first.end, second.takeId], ['a', 0.4, 14.4, 'b']);
  assert.ok(pkg.hooks.every((h) => h.text.startsWith(HELLO)), 'the hook is the first thing that was understood');
  assert.ok(pkg.scenes.every((s) => plan.lines.some((l) => l.sceneId === s.id && l.status === 'kept')));
  const without = built([take('a', [HELLO, BILL]), take('b', [CARE, MONEY])]).pkg;
  const failed = (p) => contentChecks(p, { settings }).filter((c) => c.status !== 'pass').map((c) => c.id);
  assert.deepEqual(failed(pkg), failed(without), 'no check trips over it');
});

test('a dropped sentence keeps the place where it was said, not where the same words were said better', () => {
  const takes = [take('a', [`haan, ${BILL}`, HELLO, CARE]), take('b', [BILL, MONEY, END, ASIDE, 'kal subah phir se kaam'])];
  const { plan } = built(takes);
  const [gone] = plan.lines.filter((l) => l.status === 'dropped');
  assert.equal(gone.takeId, 'a');
});

test('asked lines stay in and carry a mark: the reason, the line the model points at, the facts said only there', () => {
  const takes = [take('a', [HELLO, BILL, ASIDE, 'bill kaagaz par aa jaata', CARE, MONEY])];
  const { plan } = built(takes, [keep, keep, no('aside'), no('repeat', 1), keep, no('unfinished')]);
  const ids = plan.lines.map((l) => l.id);
  assert.ok(plan.lines.every((l) => l.status === 'kept'));
  assert.deepEqual(plan.marks, [
    { lineId: ids[2], ask: 'fact', facts: ['Paytm'] },
    { lineId: ids[3], ask: 'again', like: ids[1] },
    { lineId: ids[5], ask: 'side' },
  ]);
  assert.equal(plan.by, 'first edit: simple rules and the free AI');
});

test('tellings of one thing are kept with their take and word numbers', () => {
  const { plan } = built([take('a', [HELLO, BILL]), take('b', [BILL, CARE, MONEY])]);
  assert.deepEqual(plan.tellings, [[
    { lineId: plan.lines[1].id, takeId: 'a', firstWord: 7, lastWord: 13 },
    { lineId: plan.lines[2].id, takeId: 'b', firstWord: 0, lastWord: 6 },
  ]]);
});

test('every point keeps a line that is neither out nor asked, however much is asked', () => {
  const sentences = Array.from({ length: 12 }, (_, i) => `dukaan ${['bill', 'paisa', 'maal', 'naam'][i % 4]} number ${i + 20} wala kaam alag hai`);
  const answer = sentences.map((_, i) => ([0, 5, 11].includes(i) ? keep : no('aside')));
  const { pkg, plan } = built([take('a', sentences)], answer);
  const marked = new Set(plan.marks.map((m) => m.lineId));
  assert.ok(pkg.scenes.length >= 3);
  for (const scene of pkg.scenes) assert.ok(plan.lines.some((l) => l.sceneId === scene.id && l.status === 'kept' && !marked.has(l.id)), scene.id);
});

test('when the answer asks everything, the longest asked lines stay without a mark so three points can be made', () => {
  const sentences = [BILL, CARE, MONEY, 'haan', END, HELLO];
  const { pkg, plan } = built([take('a', sentences)], sentences.map(() => no('aside')));
  assert.equal(pkg.scenes.length, 3);
  assert.equal(plan.marks.length, 2);
});

test('a recording of two sentences still makes three points', () => {
  const { pkg, plan } = built([take('a', [BILL, MONEY])]);
  assert.equal(pkg.scenes.length, 3);
  assert.ok(plan.lines.every((l) => l.status === 'kept'));
  assert.throws(() => built([take('a', ['haan', 'ji'])]), (e) => e.status === 422 && /too short/i.test(e.message));
});

test('more than 400 sentences over all takes is refused with the real limit', () => {
  const many = (from) => Array.from({ length: 201 }, (_, i) => `kaam ${i + from} dukaan ${i + from} wala`);
  assert.throws(() => built([take('a', many(100)), take('b', many(400))]), (e) => e.status === 422 && /400 sentences/.test(e.message));
});

test('when the opening sentence is cut, the hook is what plays first and the hook check passes', () => {
  const { pkg, plan } = built([take('a', ['dukaan ka invoice', BILL, CARE, MONEY])], [no('unfinished'), keep, keep, keep]);
  assert.equal(plan.lines[0].status, 'dropped');
  assert.equal(pkg.hooks[0].text, `${BILL}.`);
  const qc = contentChecks(pkg, { settings }).filter((c) => c.id === 'hook.matches');
  assert.ok(qc.length && qc.every((c) => c.status !== 'fail'), JSON.stringify(qc));
});

test('a mark and a telling stay only while their line id still says the same words', () => {
  const plan = {
    lines: [{ id: 'p1:1', text: 'one.' }, { id: 'p1:2', text: 'two.' }, { id: 'p2:1', text: 'three.' }],
    marks: [{ lineId: 'p1:1', ask: 'again', like: 'p2:1' }, { lineId: 'p1:2', ask: 'side' }, { lineId: 'p2:1', ask: 'side' }],
    tellings: [[{ lineId: 'p1:1' }, { lineId: 'p2:1' }], [{ lineId: 'p1:1' }, { lineId: 'p1:2' }]],
  };
  // p1:2 now says other words (a split gave the id to another line) and p2:1 is gone.
  const after = { takePlan: { ...plan, lines: [{ id: 'p1:1', text: 'one.' }, { id: 'p1:2', text: 'other.' }] } };
  const settled = settleMarks({ takePlan: plan }, after).takePlan;
  assert.deepEqual(settled.marks, [{ lineId: 'p1:1', ask: 'again' }]);
  assert.equal(settled.tellings, undefined);
  assert.deepEqual(after.takePlan.marks, plan.marks, 'the input is not changed');
});

test('a mark stays when its point only moves', () => {
  const takes = [take('a', [HELLO, BILL, ASIDE, CARE, MONEY, END])];
  const { pkg } = built(takes, [keep, keep, no('aside'), keep, keep, keep]);
  const project = createEditProject(withDelivery(pkg));
  const last = project.package.scenes.at(-1);
  const moved = applyEditorCommand(project, { type: 'point.move', sceneId: last.id, toIndex: 1 }).project.package;
  assert.deepEqual(moved.takePlan.marks, project.package.takePlan.marks);
});

test('the takes and the edit are not changed', () => {
  const takes = [take('a', [HELLO, BILL]), take('b', [BILL, CARE, MONEY])];
  const edit = firstEdit({ takes });
  const before = JSON.stringify([takes, edit]);
  packageFromTakes(placeholder(), { takes, edit });
  assert.equal(JSON.stringify([takes, edit]), before);
  assert.equal(byText(packageFromTakes(placeholder(), { takes, edit }).takePlan, BILL).length, 2);
});
