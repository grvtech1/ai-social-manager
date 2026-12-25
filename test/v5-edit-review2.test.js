// UI3 step 8, second review of the Edit screen: a later success must never hide a warning about an earlier change, and a Retry must never put an
// older wish over a newer one. The REAL Edit route runs on a stand-in page (test/v5-edit-route-kit.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { open } from './v5-edit-route-kit.js';

const word = (i) => ({ w: String(i) });
const LOST = { message: 'oops' };

test('a lost reply to one cut stays on the chip when the next cut is saved, and leaving still asks', async (t) => {
  const p = await open(t);
  p.hold();
  await p.click(word(3));
  await p.click(word(5));
  p.refuseWrite(1, 500, LOST);
  await p.release();
  assert.match(p.text('#e-status'), /Not sure this was saved/, 'the later save did not clear the doubt');
  assert.doesNotMatch(p.text('#e-status'), /Saved in your draft/);
  assert.equal(p.leave(), true, 'leaving still asks');
});

test('Dismiss clears the doubt of a lost reply', async (t) => {
  const p = await open(t);
  p.refuseWrite(1, 500, LOST);
  await p.click(word(3));
  assert.match(p.text('#e-status'), /Not sure this was saved/);
  await p.click({ dismiss: '' });
  assert.doesNotMatch(p.text('#e-status'), /Not sure/);
});

const FULL = { code: 'validation_failed', message: 'The draft is full' };
const cutsOf = (p) => JSON.stringify(p.truth().takePlan.lines.map((l) => l.cuts));

test('a second Retry never puts an old cut back over his newer keep of the same word', async (t) => {
  const p = await open(t);
  p.refuseWrite(1, 422, FULL);
  p.refuseWrite(2, 422, FULL);
  await p.click(word(3));
  await p.click({ retry: '' }); // refused again: still a failure that remembers its words
  await p.click(word(3)); // cut, saved
  await p.click(word(3)); // keep, saved
  const before = cutsOf(p);
  const writes = p.writes.length;
  await p.click({ retry: '' });
  assert.equal(p.writes.length, writes, 'nothing old is sent again');
  assert.equal(cutsOf(p), before);
});

const sentPaths = (p) => p.writes.map((w) => w.path.split('/').pop());

test('Undo behind a refused change of any kind does nothing, so it never undoes an older edit', async (t) => {
  const p = await open(t);
  await p.click(word(3)); // an older saved cut
  const before = cutsOf(p);
  p.hold();
  await p.click({ cap: 'clean' });
  await p.ctrlZ();
  p.refuseWrite(2, 422, FULL);
  await p.release();
  assert.ok(!sentPaths(p).includes('undo'), `no undo was sent: ${sentPaths(p)}`);
  assert.equal(cutsOf(p), before, 'the older cut is still there');
});

test('Undo while a Retry is sending does not say the change was not saved when it was', async (t) => {
  const p = await open(t);
  p.refuseWrite(1, 422, FULL);
  await p.click(word(3));
  p.hold();
  await p.click({ retry: '' });
  await p.ctrlZ();
  await p.release();
  assert.ok(sentPaths(p).includes('undo'), `the Undo was sent after the Retry saved: ${sentPaths(p)}`);
  assert.doesNotMatch(p.shown('#e-head'), /not saved/i);
});
