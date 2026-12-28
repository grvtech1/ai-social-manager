// UI3 step 8 S3, second review: Next: Post never applies over a change that is not saved; leaving the screen while a change waits (or failed) asks first, and what was
// queued is still sent if he leaves anyway; Retry never replays an old change over a newer one; an Undo pressed right after a cut belongs to that cut.
// The REAL Edit route on a stand-in page, with the real command function behind it (test/v5-edit-route-kit.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { leaveGuard } from '../public/v2/core/leave-guard.js';
import { open } from './v5-edit-route-kit.js';
import { WAIT_MS } from '../public/v5/core/press-guard.js';
import { LEAVE_WAIT_MS } from '../public/v5/features/edit/edit.queue.js';

const readIt = () => new Promise((r) => { setTimeout(r, WAIT_MS + 100); }); // a second press of one button within WAIT_MS is a double press

const word = (i) => ({ w: String(i) });
const FULL = { code: 'validation_failed', message: 'The draft is full' };
const cutsHeld = (p) => p.truth().takePlan.wordCuts?.flatMap((x) => x.ranges.flatMap((r) => Array.from({ length: r.lastWord - r.firstWord + 1 }, (_, k) => r.firstWord + k))) ?? [];
const kinds = (p) => p.writes.map((w) => w.path.split('/').pop());
const settleMore = () => new Promise((r) => { setTimeout(r, 5); });
const slowSave = () => new Promise((r) => { setTimeout(r, LEAVE_WAIT_MS + 50); }); // longer than the page waits for a save before it asks

test('Next: Post does not apply while a change before it failed; it says why and keeps Retry and Dismiss; after Retry it applies', async (t) => {
  const p = await open(t);
  p.refuseWrite(1, 422, FULL);
  await p.click(word(3));
  await p.click({}, { id: 'e-next' });
  assert.deepEqual(kinds(p), ['command'], 'no apply was sent');
  assert.match(p.shown('#e-head'), /not saved yet/);
  assert.match(p.shown('#e-sacts'), /data-retry/);
  assert.match(p.shown('#e-sacts'), /data-dismiss/);
  await p.click({ retry: '' });
  await readIt();
  await p.click({}, { id: 'e-next' });
  assert.deepEqual(kinds(p), ['command', 'command', 'apply']);
});

test('Next: Post does not apply while the answer to a change is unknown; Dismiss lets it go on', async (t) => {
  const p = await open(t);
  p.refuseWrite(1, 500, { message: 'oops' });
  await p.click(word(3));
  assert.match(p.text('#e-status'), /Not sure this was saved/);
  await p.click({}, { id: 'e-next' });
  assert.deepEqual(kinds(p), ['command']);
  assert.match(p.shown('#e-head'), /may not be saved/, 'with only Dismiss on the screen, it names Dismiss and not Retry');
  assert.match(p.shown('#e-sacts'), /data-dismiss/);
  await p.click({ dismiss: '' });
  await readIt();
  await p.click({}, { id: 'e-next' });
  assert.deepEqual(kinds(p), ['command', 'apply']);
});

test('leaving while a save is a moment from done asks nothing: the page waits for it, then goes', async (t) => {
  const p = await open(t);
  p.hold();
  await p.click(word(3));
  const answer = leaveGuard.get()({ from: 'a', to: 'b' });
  await settleMore();
  assert.doesNotMatch(p.shown('#e-dialog'), /e-leave-dialog/, 'no question yet');
  await p.release();
  assert.equal(await answer, true);
  assert.doesNotMatch(p.shown('#e-dialog'), /e-leave-dialog/);
  assert.deepEqual(cutsHeld(p), [3]);
});

test('leaving while a save is on its way that is then refused asks: the change would be lost', async (t) => {
  const p = await open(t);
  p.hold();
  p.refuseWrite(1, 422, FULL);
  await p.click(word(3));
  const answer = leaveGuard.get()({ from: 'a', to: 'b' });
  await p.release();
  await settleMore();
  assert.match(p.shown('#e-dialog'), /id="e-leave-dialog"/);
  await p.click({ leaveDo: 'stay' });
  assert.equal(await answer, false);
});

test('leaving while a save takes long asks first; Stay keeps the page, nothing is lost', async (t) => {
  const p = await open(t);
  assert.equal(leaveGuard.get()({ from: 'a', to: 'b' }), true, 'nothing waiting: no question');
  p.hold();
  await p.click(word(3));
  const answer = leaveGuard.get()({ from: 'a', to: 'b' });
  assert.ok(answer instanceof Promise, 'a question');
  await slowSave();
  assert.match(p.shown('#e-dialog'), /id="e-leave-dialog"/);
  await p.click({ leaveDo: 'stay' });
  assert.equal(await answer, false);
  assert.doesNotMatch(p.shown('#e-dialog'), /e-leave-dialog/);
  await p.release();
  assert.deepEqual(cutsHeld(p), [3]);
});

test('leaving anyway: what was queued is still sent after the page is gone', async (t) => {
  const p = await open(t);
  p.hold();
  await p.click(word(3));
  await p.click(word(5));
  const answer = leaveGuard.get()({ from: 'a', to: 'b' });
  await slowSave();
  await p.click({ leaveDo: 'go' });
  assert.equal(await answer, true);
  p.unmount();
  await p.release();
  assert.deepEqual(kinds(p), ['command', 'command'], 'both were sent');
  assert.deepEqual(cutsHeld(p), [3, 5], 'and saved');
});

test('a failed change on screen, and an unknown one, also stop a leave and the tab closing', async (t) => {
  const p = await open(t);
  p.refuseWrite(1, 422, FULL);
  await p.click(word(3));
  assert.ok(leaveGuard.get()({}) instanceof Promise, 'failed: asks');
  assert.equal(p.leave(), true, 'failed: the browser asks too');
  await p.click({ leaveDo: 'stay' });
  await p.click({ dismiss: '' });
  assert.equal(leaveGuard.get()({}), true);
  assert.equal(p.leave(), false);
});

test('Retry does not replay an old change over a newer one on the same words', async (t) => {
  const p = await open(t);
  p.refuseWrite(1, 422, FULL);
  p.refuseWrite(2, 422, FULL);
  await p.click(word(3));
  await p.click(word(5));
  assert.match(p.text('#e-alert'), /2 changes/);
  p.allowWrites();
  await p.click(word(3));
  assert.match(p.text('#e-alert'), /Could not save\. Your last change is not kept\./, 'only the change on word 5 is left');
  await p.click({ retry: '' });
  assert.deepEqual(cutsHeld(p), [3, 5]);
  assert.equal(p.writes.filter((w) => w.body.command?.ranges[0].firstWord === 3).length, 2, 'word 3: refused once, saved once, never sent again by Retry');
});

test('an Undo that was refused has no Retry (its order matters); a saved Undo takes Retry from the older failures', async (t) => {
  const p = await open(t);
  await p.click(word(3));
  p.refuseWrite(2, 422, FULL);
  await p.click({ travel: 'undo' });
  assert.match(p.text('#e-alert'), /Could not save/);
  assert.doesNotMatch(p.shown('#e-sacts'), /data-retry/);
  assert.match(p.shown('#e-sacts'), /data-dismiss/);
});

test('a saved Undo or Redo makes older failures not retryable', async (t) => {
  const p = await open(t);
  await p.click(word(3));
  p.refuseWrite(2, 422, FULL);
  await p.click(word(5));
  assert.match(p.shown('#e-sacts'), /data-retry/);
  await p.click({ travel: 'undo' });
  assert.deepEqual(cutsHeld(p), []);
  assert.doesNotMatch(p.shown('#e-sacts'), /data-retry/);
  assert.match(p.text('#e-alert'), /Could not save/);
});

test('an Undo pressed right after a cut belongs to that cut: if the cut is refused the Undo does nothing, and says so', async (t) => {
  const p = await open(t);
  await p.click(word(5));
  await p.click(word(7));
  p.hold();
  p.refuseWrite(3, 422, FULL);
  await p.click(word(3));
  await p.ctrlZ();
  await p.release();
  assert.deepEqual(kinds(p), ['command', 'command', 'command'], 'no undo was sent');
  assert.deepEqual(cutsHeld(p), [5, 7], 'the older saved cuts are still there');
  assert.match(p.shown('#e-doc'), /role="alert"[^]*The draft is full[^]*Undo did nothing/, 'where he works, after the reason of the refusal');
});

test('an Undo after a saved cut still undoes it', async (t) => {
  const p = await open(t);
  p.hold();
  await p.click(word(3));
  await p.ctrlZ();
  await p.release();
  assert.deepEqual(kinds(p), ['command', 'undo']);
  assert.deepEqual(cutsHeld(p), []);
});
