// UI3 step 8 S1: the status chip (what is true about his work right now) and what a Reset would take away (pure).
import test from 'node:test';
import assert from 'node:assert/strict';
import { chipOf, failureOf } from '../public/v5/features/edit/status.model.js';
import { lossOf } from '../public/v5/features/edit/reset.model.js';
import { deepFreeze, PKG, TAKE, RULES, withPlan } from './v5-edit-fixture.js';
import { buildDoc } from '../public/v5/features/edit/doc.model.js';

const docOf = (pkg = PKG) => buildDoc({ pkg, take: TAKE, rules: RULES });

test('saving wins over everything but a failure', () => {
  assert.deepEqual(chipOf({ saving: true, dirty: true }), { key: 'saving', retry: false });
  assert.deepEqual(chipOf({ saving: true, failed: false, dirty: false }), { key: 'saving', retry: false });
});

test('a change that could not be saved says so, with Retry, even while the next save runs', () => {
  assert.deepEqual(chipOf({ failed: true, dirty: true }), { key: 'failed', retry: true, n: 1 });
  assert.deepEqual(chipOf({ failed: true, saving: true }), { key: 'failed', retry: true, n: 1 });
});

test('a draft with changes is saved in the draft, not in the video yet', () => {
  assert.deepEqual(chipOf({ dirty: true }), { key: 'draft', retry: false });
});

test('a draft equal to his video says it is in the video', () => {
  assert.deepEqual(chipOf({ dirty: false }), { key: 'video', retry: false });
  assert.deepEqual(chipOf({}), { key: 'video', retry: false });
});

test('a draft on an older version is neither: it says so', () => {
  assert.deepEqual(chipOf({ stale: true, dirty: false }), { key: 'stale', retry: false });
  assert.deepEqual(chipOf({ stale: true, saving: true }), { key: 'saving', retry: false });
});

const step = (type, extra = {}) => ({ type, applied: true, commandKinds: [type], ...extra });

test('a reset names the cuts that are in the draft now (not the steps that made them), and says whether anything else would go', () => {
  const history = deepFreeze([step('words.cut'), step('words.cut'), step('insert.set'), step('words.cut', { applied: false })]);
  assert.deepEqual(lossOf(history, docOf()), { cuts: 2, other: true }, 'two cut ranges in the draft; an insert step is another change');
  assert.deepEqual(lossOf(deepFreeze([step('words.cut')]), docOf()), { cuts: 2, other: false });
});

test('a cut put back leaves no cut to name, and a sentence left out counts', () => {
  const none = docOf(withPlan((p) => ({ ...p, wordCuts: [] })));
  assert.deepEqual(lossOf(deepFreeze([step('words.cut'), step('words.cut')]), none), { cuts: 0, other: false }, 'a cut and its restore: nothing to name');
  const left = docOf(withPlan((p) => ({ ...p, wordCuts: [], lines: p.lines.map((l) => (l.id === 'l2' ? { ...l, status: 'dropped', decision: 'drop' } : l)) })));
  assert.deepEqual(lossOf(deepFreeze([step('line.decision')]), left), { cuts: 1, other: true });
});

test('no history, or a history that is not a list, loses nothing it can count', () => {
  assert.deepEqual(lossOf([], null), { cuts: 0, other: false });
  assert.deepEqual(lossOf(undefined, null), { cuts: 0, other: false });
  assert.deepEqual(lossOf('x', null), { cuts: 0, other: false });
});

test('a save whose answer never came is "unsure": not called failed (it may have gone through), no Retry, and it beats saving only until the next change starts', () => {
  assert.deepEqual(chipOf({ unsure: true, dirty: true }), { key: 'unsure', retry: false });
  assert.deepEqual(chipOf({ unsure: true, failed: true }), { key: 'failed', retry: true, n: 1 });
  assert.deepEqual(chipOf({ unsure: true, saving: true }), { key: 'unsure', retry: false });
});

test('several failures are counted; a failure that cannot be sent again has no Retry; a failed step (Next, cleanup) is its own state', () => {
  assert.deepEqual(chipOf({ failed: 3, retryable: false }), { key: 'failed', retry: false, n: 3 });
  assert.deepEqual(chipOf({ stepFailed: true, dirty: true }), { key: 'stepFailed', retry: false });
  assert.deepEqual(chipOf({ stepFailed: true, saving: true }), { key: 'stepFailed', retry: false }, 'a step that failed stays until it is dealt with');
  assert.deepEqual(chipOf({ failed: 1, stepFailed: true }), { key: 'failed', retry: true, n: 1 });
});

test('failureOf reads the failed list: how many changes, whether any can be sent again, whether a step failed', () => {
  assert.deepEqual(failureOf([]), { failed: 0, retryable: false, stepFailed: false });
  assert.deepEqual(failureOf([{ task: () => {}, step: false }, { task: null, step: false }]), { failed: 2, retryable: true, stepFailed: false });
  assert.deepEqual(failureOf([{ task: null, step: true }]), { failed: 0, retryable: false, stepFailed: true });
});
