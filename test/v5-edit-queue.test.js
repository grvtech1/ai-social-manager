// App v5 P1C (PR C4): the Edit screen's change queue (public/v5/features/edit/edit.queue.js). Changes run one at a time in
// order; a step that throws (even while drawing) is reported through onCrash and never stops the steps after it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createQueue } from '../public/v5/features/edit/edit.queue.js';

test('steps run one at a time, in order', async () => {
  const seen = [];
  const q = createQueue(() => {});
  const slow = q.add(async () => { await new Promise((r) => setTimeout(r, 20)); seen.push('a'); });
  const fast = q.add(async () => { seen.push('b'); });
  await Promise.all([slow, fast]);
  assert.deepEqual(seen, ['a', 'b']);
});

test('a step that throws is reported, its promise still settles, and the next steps run', async () => {
  const crashes = [];
  const seen = [];
  const q = createQueue((err) => crashes.push(err.message));
  const bad = q.add(() => { throw new Error('draw failed'); });
  const next = q.add(async () => { seen.push('next'); });
  await assert.doesNotReject(bad);
  await next;
  assert.deepEqual(crashes, ['draw failed']);
  assert.deepEqual(seen, ['next']);
  await q.add(async () => { seen.push('later'); });
  assert.deepEqual(seen, ['next', 'later']);
});

test('even when the crash report itself throws, the queue goes on', async () => {
  const seen = [];
  const q = createQueue(() => { throw new Error('report failed too'); });
  await assert.doesNotReject(q.add(() => { throw new Error('x'); }));
  await q.add(async () => { seen.push('still runs'); });
  assert.deepEqual(seen, ['still runs']);
});
