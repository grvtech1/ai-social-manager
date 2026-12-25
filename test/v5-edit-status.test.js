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
