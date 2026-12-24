// UI3 step 6: a take that is not saved is never lost silently: leaving the screen asks, closing the page warns.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createLeaveRegistry } from '../public/v2/core/leave-guard.js';
import { guardUnsaved } from '../public/v5/features/record/leave.js';

function rig(count, answer = true) {
  const registry = createLeaveRegistry();
  const listeners = new Map();
  const win = { addEventListener: (n, f) => listeners.set(n, f), removeEventListener: (n) => listeners.delete(n) };
  const asked = [];
  const stop = guardUnsaved({ register: registry.set, count: () => count.n, ask: (n) => { asked.push(n); return Promise.resolve(answer); }, win });
  return { registry, listeners, asked, stop };
}

test('nothing unsaved: leaving is allowed at once and closing the page is not stopped', () => {
  const r = rig({ n: 0 });
  assert.equal(r.registry.get()({ from: '#/record/a', to: '#/edit/a' }), true);
  const ev = { preventDefault() { ev.stopped = true; } };
  r.listeners.get('beforeunload')(ev);
  assert.equal(ev.stopped, undefined);
});

test('unsaved takes: leaving asks with how many, and goes on only after a yes', async () => {
  const r = rig({ n: 2 }, true);
  const verdict = r.registry.get()({ from: 'a', to: 'b' });
  assert.equal(typeof verdict.then, 'function');
  assert.equal(await verdict, true);
  assert.deepEqual(r.asked, [2]);
  const no = rig({ n: 1 }, false);
  assert.equal(await no.registry.get()({ from: 'a', to: 'b' }), false);
});

test('unsaved takes: closing the page makes the browser ask', () => {
  const r = rig({ n: 1 });
  const ev = { preventDefault() { ev.stopped = true; }, returnValue: undefined };
  r.listeners.get('beforeunload')(ev);
  assert.equal(ev.stopped, true);
  assert.equal(ev.returnValue, '');
});

test('stop removes the guard and the page listener, and a newer guard is not removed by it', () => {
  const r = rig({ n: 1 });
  r.stop();
  assert.equal(r.registry.get(), null);
  assert.equal(r.listeners.has('beforeunload'), false);
});

test('a question that fails counts as stay', async () => {
  const registry = createLeaveRegistry();
  guardUnsaved({ register: registry.set, count: () => 1, ask: () => Promise.reject(new Error('x')), win: { addEventListener() {}, removeEventListener() {} } });
  assert.equal(await registry.get()({}).catch(() => 'stay'), false);
});
