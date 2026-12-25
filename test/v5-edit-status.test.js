// UI3 step 8 S1: the status chip (what is true about his work right now) and what a Reset would take away (pure).
import test from 'node:test';
import assert from 'node:assert/strict';
import { chipOf, failureOf } from '../public/v5/features/edit/status.model.js';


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

// One table for every combination of the four things that can be wrong or going on. The order is: failed, saving, unsure, step failed.
// Dismiss clears only the message that is shown; the next one then shows.
import { statusParts, statusView } from '../public/v5/features/edit/status.view.js';
import { afterDismiss } from '../public/v5/features/edit/status.model.js';

const KEYS = (failed, saving, unsure, stepFailed) => (failed ? 'failed' : saving ? 'saving' : unsure ? 'unsure' : stepFailed ? 'stepFailed' : 'video');

test('the chip for every combination of failed, saving, unsure and step failed: which message, which buttons, what Dismiss clears', () => {
  for (const mask of Array.from({ length: 16 }, (_, i) => i)) {
    const [failed, saving, unsure, stepFailed] = [mask & 1, mask & 2, mask & 4, mask & 8].map(Boolean);
    const name = JSON.stringify({ failed, saving, unsure, stepFailed });
    const chip = chipOf({ failed: failed ? 1 : 0, retryable: true, saving, unsure, stepFailed });
    const key = KEYS(failed, saving, unsure, stepFailed);
    assert.equal(chip.key, key, name);
    const parts = statusParts(chip);
    assert.equal(parts.retry, failed, `Retry only with failed changes: ${name}`);
    assert.equal(parts.dismiss, key === 'failed' || key === 'unsure' || key === 'stepFailed', `Dismiss for what can be let go: ${name}`);
    const fails = [...(failed ? [{ task: () => {}, step: false }] : []), ...(stepFailed ? [{ task: null, step: true }] : [])];
    const after = afterDismiss(key, { fails, unsure });
    const left = chipOf({ ...failureOf(after.fails), unsure: after.unsure });
    if (key === 'failed') assert.deepEqual([after.fails.some((f) => !f.step), after.fails.some((f) => f.step), after.unsure], [false, stepFailed, unsure], `Dismiss clears only the failed changes: ${name}`);
    if (key === 'unsure') assert.deepEqual([after.fails.length, after.unsure], [fails.length, false], `Dismiss clears only the doubt: ${name}`);
    if (key === 'stepFailed') assert.deepEqual([after.fails.length, after.unsure], [0, unsure], `Dismiss clears only the failed step: ${name}`);
    if (key === 'unsure' && stepFailed) assert.equal(left.key, 'stepFailed', 'the step message shows after the doubt is let go');
  }
});

test('"Saving" is shown over a doubt, and a doubt over a failed step', () => {
  assert.equal(chipOf({ saving: true, unsure: true }).key, 'saving');
  assert.equal(chipOf({ unsure: true, stepFailed: true }).key, 'unsure');
  assert.match(String(statusView({ key: 'unsure', retry: false })), /data-dismiss/);
});

test('a save whose answer never came is "unsure": not called failed (it may have gone through), no Retry; a failed change and a running save both show over it', () => {
  assert.deepEqual(chipOf({ unsure: true, dirty: true }), { key: 'unsure', retry: false });
  assert.deepEqual(chipOf({ unsure: true, failed: true }), { key: 'failed', retry: true, n: 1 });
  assert.deepEqual(chipOf({ unsure: true, saving: true }), { key: 'saving', retry: false });
});

test('several failures are counted; a failure that cannot be sent again has no Retry; a failed step (Next, cleanup) is its own state', () => {
  assert.deepEqual(chipOf({ failed: 3, retryable: false }), { key: 'failed', retry: false, n: 3 });
  assert.deepEqual(chipOf({ stepFailed: true, dirty: true }), { key: 'stepFailed', retry: false });
  assert.deepEqual(chipOf({ stepFailed: true, saving: true }), { key: 'saving', retry: false }, 'a save on its way is shown first; the failed step is still there after it');
  assert.deepEqual(chipOf({ failed: 1, stepFailed: true }), { key: 'failed', retry: true, n: 1 });
});

test('failureOf reads the failed list: how many changes, whether any can be sent again, whether a step failed', () => {
  assert.deepEqual(failureOf([]), { failed: 0, retryable: false, stepFailed: false });
  assert.deepEqual(failureOf([{ task: () => {}, step: false }, { task: null, step: false }]), { failed: 2, retryable: true, stepFailed: false });
  assert.deepEqual(failureOf([{ task: null, step: true }]), { failed: 0, retryable: false, stepFailed: true });
});
