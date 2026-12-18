// W3.2 S4: the Review screen holds places ("slots") that other features fill. Contract: mount(el, { detail, api, reload })
// -> { cleanup, focusTarget }. The host mounts each slot once per drawing, cleans it before the next and on leaving.
import test from 'node:test';
import assert from 'node:assert/strict';
import { SLOTS } from '../public/v5/features/review/review.slots.js';
import { slotHost } from '../public/v5/features/review/review.host.js';
import { approveSlot } from '../public/v5/features/approve/approve.slot.js';

test('the production slot list holds exactly the Approve slot', () => {
  assert.ok(Array.isArray(SLOTS) && Object.isFrozen(SLOTS));
  assert.deepEqual(SLOTS, [approveSlot]);
});

test('a slot is mounted once, cleaned once, gets the same api, and its focus target wins', () => {
  const calls = [];
  const target = { id: 'box' };
  const api = () => {};
  const slot = { mount: (el, ctx) => { calls.push(['mount', el, ctx.api, ctx.detail.item.id, typeof ctx.reload]); return { cleanup: () => calls.push(['cleanup']), focusTarget: () => target }; } };
  const host = slotHost([slot]);
  host.mount((i) => `el-${i}`, { detail: { item: { id: 'cnt_1' } }, api, reload: () => {} });
  assert.deepEqual(calls, [['mount', 'el-0', api, 'cnt_1', 'function']]);
  assert.equal(host.focusTarget(), target);
  host.cleanup();
  host.cleanup(); // a second clean (leaving after a redraw) does nothing more
  assert.deepEqual(calls.map((c) => c[0]), ['mount', 'cleanup']);
  assert.equal(host.focusTarget(), null);
});

test('a layout without a place for the slot (approved, posts, not ready) does not mount it', () => {
  const calls = [];
  const slot = { mount: (el) => { calls.push(el.id); return { cleanup: () => calls.push('cleanup') }; } };
  const host = slotHost([slot]);
  assert.doesNotThrow(() => host.mount(() => null, { detail: {}, api: null, reload: null }));
  assert.deepEqual(calls, []);
  assert.equal(host.focusTarget(), null);
});

test('a slot that throws does not leave the slots before it mounted', () => {
  const calls = [];
  const good = { mount: () => ({ cleanup: () => calls.push('cleanup good') }) };
  const bad = { mount: () => { throw Error('boom'); } };
  const host = slotHost([good, bad]);
  assert.throws(() => host.mount(() => ({}), { detail: {} }), /boom/);
  host.cleanup();
  assert.deepEqual(calls, ['cleanup good']);
});

test('each slot keeps its own memory across redraws of the same page, and a new page starts empty', () => {
  const seen = [];
  const slot = { mount: (el, ctx) => { seen.push(ctx.memo.get()); ctx.memo.set((ctx.memo.get() ?? 0) + 1); return {}; } };
  const host = slotHost([slot]);
  host.mount(() => ({}), { detail: {} });
  host.mount(() => ({}), { detail: {} });
  slotHost([slot]).mount(() => ({}), { detail: {} });
  assert.deepEqual(seen, [undefined, 1, undefined]);
});

test('a redraw cleans the old slot before the new one is mounted; a slot with no focus target gives none', () => {
  const calls = [];
  const slot = { mount: () => { calls.push('mount'); return { cleanup: () => calls.push('cleanup') }; } };
  const host = slotHost([slot]);
  host.mount(() => ({}), { detail: {}, api: null, reload: null });
  host.mount(() => ({}), { detail: {}, api: null, reload: null });
  assert.deepEqual(calls, ['mount', 'cleanup', 'mount']);
  assert.equal(host.focusTarget(), null);
  assert.equal(slotHost([]).focusTarget(), null);
});
