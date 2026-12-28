// Speech nobody understood (an entry of the transcript, src/edit/unheard.js) among the words he chooses in his text. It is no word to press, so it is cut and
// put back as the whole line it is, together with the sentences around it, in the same one step. The server function here is the real one. Made-up talk only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyEditorCommand } from '../src/content/edit-project.js';
import { buildDoc } from '../public/v5/features/edit/doc.model.js';
import { screenState } from '../public/v5/features/edit/edit.data.js';
import { stepOf, wordsIn } from '../public/v5/features/edit/cut.model.js';
import { selectionOf, stepLines, stepRange } from '../public/v5/features/edit/selection.model.js';
import { predictAll } from '../public/v5/features/edit/optimistic.model.js';
import { ID, fakeVideo, open } from './v5-edit-route-kit.js';
import { editorTakes, firstPackage, takesAnswer } from './v5-edit-first-fixture.js';
import { missed, take } from './first-edit-helpers.js';

const TAKES = [take('t1', ['Your plants die because of one small habit', missed(14), 'Most people water them every single morning', 'The roots cannot breathe when the soil stays wet', 'A root needs air just like you do', 'Push one finger into the soil before you pour'])];
const PKG = firstPackage({ takes: TAKES, answer: Array.from({ length: 5 }, () => ({ use: true, reason: null, sameAs: null })) });
const docOf = (pkg) => {
  const s = screenState({ detail: { item: { id: 'c1' } }, editor: { rev: 1, takes: editorTakes(TAKES), project: { package: pkg } }, takes: takesAnswer(TAKES) });
  return buildDoc({ pkg: s.pkg, take: s.take, rules: s.rules });
};
const saved = (pkg, commands) => commands.reduce((p, c) => applyEditorCommand({ package: p }, c, { takeWords: TAKES[0].words }).project.package, pkg);
/** The first point: his first sentence, the part nobody understood, his second sentence. */
const states = (doc) => doc.lines.slice(0, 3).map((l) => l.missed ?? l.kind);
// words 0 to 7, the part nobody understood, words 9 to 15
const FIRST = 0;
const PART = 8;
const SECOND = 9;
const base = docOf(PKG);

test('the made-up talk is what this test thinks it is', () => {
  assert.deepEqual(states(base), ['kept', 'open', 'kept']);
  assert.deepEqual(base.words.filter((w) => w.unheard).map((w) => w.i), [PART]);
  assert.equal(base.words[SECOND].text, 'Most');
});

test('cut with the sentences around it: one step, the bar counts the sentences that go, and nothing asks about it again', () => {
  const { step } = selectionOf(base, { from: FIRST, to: SECOND + 1 });
  assert.deepEqual([step.out, step.count], [true, { lines: 1, words: 2 }], 'it was not in his video: no sentence less');
  assert.deepEqual(step.commands.map((c) => c.type), ['words.cut', 'lines.decision']);
  assert.deepEqual(step.commands[1].lineIds, [base.lines[0].id, base.lines[1].id]);
  const after = docOf(saved(PKG, step.commands));
  assert.deepEqual(states(after), ['dropped', 'out', 'kept']);
  assert.deepEqual(predictAll(base, step.commands), after, 'and the screen shows it before the server has answered');
});

test('chosen alone it can be cut, or put into the video', () => {
  const { words, step } = selectionOf(base, stepLines(base, null, 1, 1));
  assert.deepEqual([words, step.out], [[PART], false]);
  assert.deepEqual(states(docOf(saved(PKG, step.commands))), ['kept', 'kept', 'kept']);
  const gone = stepOf(base, wordsIn(base, { from: PART, to: PART }), true);
  assert.deepEqual(gone.commands, [{ type: 'line.decision', lineId: base.lines[1].id, decision: 'drop' }]);
  assert.deepEqual(states(docOf(saved(PKG, gone.commands))), ['kept', 'out', 'kept']);
});

test('kept by him it is a sentence like any other: out whole, back whole', () => {
  const kept = saved(PKG, [{ type: 'line.decision', lineId: base.lines[1].id, decision: null }]);
  const { step } = selectionOf(docOf(kept), { from: 3, to: SECOND + 6 });
  assert.deepEqual(step.count, { lines: 2, words: 5 });
  const out = saved(kept, step.commands);
  assert.deepEqual(states(docOf(out)), ['kept', 'out', 'dropped']);
  const back = selectionOf(docOf(out), { from: 3, to: SECOND + 6 }).step;
  assert.deepEqual([back.out, back.count], [false, { lines: 2, words: 5 }]);
  assert.deepEqual(docOf(saved(out, back.commands)), docOf(kept));
});

test('Shift+Right goes over it to the next word: there is nothing on it to stand on', () => {
  assert.deepEqual(stepRange(base, { from: 6, to: 7 }, 1), { from: 6, to: SECOND });
  assert.deepEqual(stepRange(base, { from: SECOND + 1, to: SECOND }, -1), { from: SECOND + 1, to: 7 });
});

test('on the page: chosen with the sentence before it, one press, and one Undo asks about it again', async (t) => {
  const page = await open(t, { editorTakes: editorTakes(TAKES), pkg: PKG, video: fakeVideo(), reads: { [`/api/content/${ID}/takes`]: () => takesAnswer(TAKES) } });
  const plain = (sel) => page.shown(sel).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ');
  const status = () => page.truth().takePlan.lines.slice(0, 3).map((l) => l.status);
  await page.key('ArrowDown', { shift: true, word: 3 });
  await page.key('ArrowDown', { shift: true, word: 7 });
  assert.match(page.shown('#e-doc'), /class="w miss sel"/, 'it is marked with the words');
  assert.match(plain('#e-doc'), /Cut 1 sentence /);
  await page.key('Delete');
  assert.deepEqual(page.writes.map((w) => w.path.split('/').pop()).filter((x) => x.startsWith('command')), ['command']);
  assert.deepEqual(status(), ['dropped', 'dropped', 'kept']);
  assert.doesNotMatch(plain('#e-first'), /not understood\. It is not in your video/);
  assert.match(page.active(), new RegExp(`data-w="${SECOND}"`), 'he goes on from the next sentence');
  await page.ctrlZ();
  assert.deepEqual(status(), ['kept', 'dropped', 'kept']);
  assert.match(plain('#e-first'), /1 part was not understood\./);
});
