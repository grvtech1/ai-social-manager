// W3.2 S4: the Review screen holds places ("slots") that other features fill. Contract: mount(el, { detail, api, reload })
// -> { cleanup, focusTarget }. The host mounts each slot once per drawing, cleans it before the next and on leaving.
import test from 'node:test';
import assert from 'node:assert/strict';
import { SLOTS } from '../public/v5/features/review/review.slots.js';
import { slotHost } from '../public/v5/features/review/review.host.js';

test('the production slot list (S4: none yet; S7 adds the approve slot)', () => {
  assert.ok(Array.isArray(SLOTS) && Object.isFrozen(SLOTS));
  assert.equal(SLOTS.length, 0);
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

test('a redraw cleans the old slot before the new one is mounted; a slot with no focus target gives none', () => {
  const calls = [];
  const slot = { mount: () => { calls.push('mount'); return { cleanup: () => calls.push('cleanup') }; } };
  const host = slotHost([slot]);
  host.mount(() => null, { detail: {}, api: null, reload: null });
  host.mount(() => null, { detail: {}, api: null, reload: null });
  assert.deepEqual(calls, ['mount', 'cleanup', 'mount']);
  assert.equal(host.focusTarget(), null);
  assert.equal(slotHost([]).focusTarget(), null);
});
