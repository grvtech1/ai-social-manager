import test from 'node:test';
import assert from 'node:assert/strict';
import { createWriteGuard, lostReply } from '../public/v5/core/write-guard.js';
import { editPresses } from '../public/v5/features/edit/edit.queue.js';

test('a fast reply and a redraw do not turn a second tap into another write', () => {
  let at = 0;
  const allow = createWriteGuard(() => at);
  assert.ok(allow('publish'));
  at += 190;
  assert.equal(allow('publish'), false);
  at += 380;
  assert.equal(allow('publish'), false);
  at += 600;
  assert.ok(allow('publish'));
  assert.ok(allow('retry:youtube'));
  assert.ok(allow('retry:instagram'));
  assert.ok(createWriteGuard(() => at)('retry:instagram'));
});

test('lost replies include the transport codes, a timeout and an unreadable response', () => {
  for (const err of [{ status: 0 }, { code: 'offline' }, { code: 'timeout' }, { status: 504 }, { status: 408 }, { status: 200 }]) assert.equal(lostReply(err), true);
  for (const status of [400, 403, 409, 422]) assert.equal(lostReply({ status }), false);
});

test('a server error that says what went wrong is not a lost reply', async () => {
  for (const err of [{ status: 503, code: 'media_timeout' }, { status: 500, code: 'render_failed' }, { status: 502, code: 'tailscale_failed' }]) {
    assert.equal(lostReply(err), false, err.code);
  }
  for (const err of [{ status: 500, code: 'internal_error' }, { status: 500 }, { status: 502 }]) assert.equal(lostReply(err), true);
  const { errorParts } = await import('../public/v5/features/make/make.api.js');
  const real = errorParts({ status: 503, code: 'media_timeout', message: 'Saving this took too long and was stopped.', hint: 'Choose a smaller file, or try again.' });
  assert.equal(real.message, 'Saving this took too long and was stopped.');
});

test('an edit locks only its own action through the queue, including a replacement button', async () => {
  const gate = editPresses();
  const first = { disabled: false };
  const second = { disabled: false };
  const pending = Promise.withResolvers();
  let count = 0;
  const task = () => { count++; return pending.promise; };
  const done = gate.run('word:1', first, task);
  assert.equal(first.disabled, true);
  gate.run('word:1', second, task);
  assert.equal(count, 1);
  gate.run('word:2', {}, task);
  assert.equal(count, 2);
  pending.resolve();
  await done;
  await gate.run('word:1', second, task);
  assert.equal(count, 3);
});

test('a refused edit releases the lock and a deliberate retry can be sent', async () => {
  const gate = editPresses();
  const button = { disabled: false };
  await assert.rejects(gate.run('reset', button, async () => { throw new Error('refused'); }));
  assert.equal(button.disabled, false);
  assert.equal(await gate.run('reset', button, async () => 1), 1);
});

test('settings save and save-and-return are both disabled during a write', async () => {
  const { barView } = await import('../public/v5/features/settings/settings.view.js');
  const bar = String(barView({ count: 1, busy: true, back: '#/post/sample' }));
  for (const action of ['save', 'save-back']) assert.match(bar, new RegExp('data-act="' + action + '"[^>]*disabled'));
});

test('a missing response to a write gives no instruction to repeat blindly', async () => {
  const { errorParts } = await import('../public/v5/features/make/make.api.js');
  const { plainError } = await import('../public/v5/features/script/script.api.js');
  const err = { code: 'offline', message: 'network error' };
  assert.match(errorParts(err).message, /may have/);
  assert.match(plainError(err), /may have/);
});
