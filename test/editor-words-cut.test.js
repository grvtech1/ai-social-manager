// P1C PR C2: `words.cut` keeps or cuts single words inside kept lines. Word cuts live in takePlan.wordCuts (never
// takeExcludes: the line finder drops a whole telling that touches an excluded range).
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyEditorCommand, createEditProject, sameProject } from '../src/content/edit-project.js';
import { applyWordCut } from '../src/content/edit-words.js';
import { baseProject, deepFreeze, takeWords } from './edit-diff-helpers.js';

const ctx = (extra = {}) => ({ takeWords: takeWords(60), takeLimit: 30, author: 'owner', ...extra });
const cut = (ranges, flag = true, takeId = 'tk_a') => ({ type: 'words.cut', takeId, ranges, cut: flag });
const run = (project, command, context = ctx()) => applyEditorCommand(project, command, context).project;

test('cut then keep the same words gives back the same project, with no empty wordCuts left', () => {
  const before = deepFreeze(createEditProject(baseProject().package)); // the draft holds the checked package
  const cutOnce = run(before, cut([{ firstWord: 2, lastWord: 3 }]));
  assert.deepEqual(cutOnce.package.takePlan.wordCuts, [{ takeId: 'tk_a', ranges: [{ firstWord: 2, lastWord: 3, from: 1, to: 1.9 }] }]);
  const back = run(cutOnce, cut([{ firstWord: 2, lastWord: 3 }], false));
  assert.equal(back.package.takePlan.wordCuts, undefined);
  assert.ok(!('wordCuts' in back.package.takePlan));
  assert.ok(sameProject(before, back));
  assert.equal(before.package.takePlan.wordCuts, undefined, 'the input project is unchanged');
});

test('keeping one word of a cut range splits it; keeping a word that is not cut changes nothing', () => {
  const cutThree = run(baseProject(), cut([{ firstWord: 2, lastWord: 4 }]));
  const kept = run(cutThree, cut([{ firstWord: 3, lastWord: 3 }], false));
  assert.deepEqual(kept.package.takePlan.wordCuts[0].ranges.map((r) => [r.firstWord, r.lastWord]), [[2, 2], [4, 4]]);
  const same = run(kept, cut([{ firstWord: 10, lastWord: 10 }], false));
  assert.ok(sameProject(kept, same));
});

test('overlapping and touching ranges merge into new objects; inputs stay frozen and unchanged', () => {
  const first = deepFreeze(run(baseProject(), cut([{ firstWord: 9, lastWord: 10 }])));
  const command = deepFreeze(cut([{ firstWord: 1, lastWord: 2 }, { firstWord: 2, lastWord: 4 }, { firstWord: 5, lastWord: 5 }, { firstWord: 10, lastWord: 12 }]));
  const next = run(first, command);
  assert.deepEqual(next.package.takePlan.wordCuts[0].ranges, [
    { firstWord: 1, lastWord: 5, from: 0.5, to: 2.9 },
    { firstWord: 9, lastWord: 12, from: 4.5, to: 6.4 },
  ]);
  assert.notEqual(next.package.takePlan.wordCuts[0].ranges[1], first.package.takePlan.wordCuts[0].ranges[0]);
  assert.deepEqual(first.package.takePlan.wordCuts[0].ranges, [{ firstWord: 9, lastWord: 10, from: 4.5, to: 5.4 }]);
});

test('applyWordCut is pure: it returns a new plan and never changes its input', () => {
  const plan = deepFreeze(baseProject().package.takePlan);
  const next = applyWordCut(plan, cut([{ firstWord: 1, lastWord: 1 }]), ctx());
  assert.notEqual(next, plan);
  assert.equal(plan.wordCuts, undefined);
  assert.equal(next.wordCuts[0].ranges[0].firstWord, 1);
  assert.deepEqual(next.lines, plan.lines);
});

test('cuts on two takes stay apart, one entry per take', () => {
  const a = run(baseProject(), cut([{ firstWord: 1, lastWord: 1 }]));
  const b = run(a, cut([{ firstWord: 3, lastWord: 3 }], true, 'tk_b'));
  assert.deepEqual(b.package.takePlan.wordCuts.map((x) => x.takeId).sort(), ['tk_a', 'tk_b']);
});

test('a word outside every kept line is refused', () => {
  assert.throws(() => run(baseProject(), cut([{ firstWord: 50, lastWord: 50 }])), /inside a kept sentence/);
  // a line he left out is not kept either
  const dropped = run(baseProject(), { type: 'line.decision', lineId: 's2:1', decision: 'drop' });
  assert.throws(() => run(dropped, cut([{ firstWord: 17, lastWord: 17 }])), /inside a kept sentence/);
});

test('cutting every word of a line is refused with a plain hint', () => {
  assert.throws(() => run(baseProject(), cut([{ firstWord: 0, lastWord: 7 }])), /Leave out the whole sentence instead/);
  const most = run(baseProject(), cut([{ firstWord: 0, lastWord: 6 }]));
  assert.throws(() => run(most, cut([{ firstWord: 7, lastWord: 7 }])), /Leave out the whole sentence instead/);
});

test('estimated words, missing words, reversed ranges and a missing take are refused', () => {
  const est = takeWords(60).map((w) => ({ ...w, est: true }));
  assert.throws(() => run(baseProject(), cut([{ firstWord: 1, lastWord: 2 }]), ctx({ takeWords: est })), /measured words/);
  assert.throws(() => run(baseProject(), cut([{ firstWord: 1, lastWord: 99 }])), /That word is not in this take\./);
  assert.throws(() => run(baseProject(), cut([{ firstWord: 3, lastWord: 2 }])), /The range ends before it starts\./);
  assert.throws(() => run(baseProject(), cut([{ firstWord: 1, lastWord: 2 }]), ctx({ takeWords: undefined })), /measured words/);
});

test('only the lines engine can cut words', () => {
  const points = baseProject();
  points.package.takePlan.engine = 'points';
  assert.throws(() => run(points, cut([{ firstWord: 1, lastWord: 1 }])), /line by line/);
  const none = baseProject();
  delete none.package.takePlan;
  assert.throws(() => run(none, cut([{ firstWord: 1, lastWord: 1 }])), /Choose the takes first/);
});

test('the command schema is strict: no author from the client, 1 to 100 ranges', () => {
  assert.throws(() => run(baseProject(), { ...cut([{ firstWord: 1, lastWord: 1 }]), author: 'ai' }), /The editor command is invalid/);
  assert.throws(() => run(baseProject(), cut([])), /The editor command is invalid/);
  const many = Array.from({ length: 101 }, (_, i) => ({ firstWord: i, lastWord: i }));
  assert.throws(() => run(baseProject(), cut(many)), /The editor command is invalid/);
  assert.throws(() => run(baseProject(), cut([{ firstWord: 1, lastWord: 1, from: 0 }])), /The editor command is invalid/);
});

test('word cuts never touch takeExcludes', () => {
  const next = run(baseProject(), cut([{ firstWord: 1, lastWord: 1 }]));
  assert.equal(next.package.takePlan.takeExcludes, undefined);
});
