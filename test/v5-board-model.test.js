// App v5: the four groups of the shared stages (public/v2/shared/status-model.js) that decide which screen a video opens.
import test from 'node:test';
import assert from 'node:assert/strict';
import { STAGES } from '../public/v2/shared/status-model.js';
import { COLUMNS, columnOf, linkOf } from '../public/v5/features/home/board.model.js';

test('every stage maps to exactly one group', () => {
  const expected = { idea: 'scripts', writing: 'scripts', record: 'scripts', editing: 'making', review: 'making', ready: 'ready', scheduled: 'ready', publishing: 'ready', live: 'posted', learned: 'posted' };
  for (const s of STAGES) assert.equal(columnOf(s), expected[s], s);
  for (const s of STAGES) assert.equal(COLUMNS.filter((c) => c.stages.includes(s)).length, 1, s);
  assert.equal(columnOf('nope'), null);
  assert.ok(Object.isFrozen(COLUMNS));
});

test('the screen a video opens', () => {
  const to = (key, row = {}) => linkOf({ stage: 'editing', editable: false, fromRecording: false, failed: false, ...row }, key);
  assert.deepEqual([to('ready'), to('posted'), to('scripts'), to('scripts', { editable: true })], ['post', 'post', 'script', 'edit']);
  assert.deepEqual([to('making'), to('making', { fromRecording: true }), to('making', { stage: 'review' }), to('making', { failed: true })], ['make', 'edit', 'review', 'review']);
  assert.equal(to(null), '');
});
