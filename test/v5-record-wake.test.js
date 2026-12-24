// UI3 step 6: the wake lock behind a small adapter: held while the screen is open, asked again when the tab comes back, never an error to him.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createWake } from '../public/v5/features/record/wake.js';

function rig({ request }) {
  const doc = { visibilityState: 'visible', listeners: new Map(), addEventListener(n, f) { this.listeners.set(n, f); }, removeEventListener(n) { this.listeners.delete(n); } };
  const seen = [];
  const wake = createWake({ request, doc, onChange: (s) => seen.push(s) });
  return { wake, doc, seen };
}
const lock = () => { const l = { released: 0, cb: null, release: async () => { l.released += 1; }, addEventListener: (n, f) => { l.cb = f; } }; return l; };

test('holding asks once and says "on"', async () => {
  const l = lock();
  let asked = 0;
  const r = rig({ request: async () => { asked += 1; return l; } });
  await r.wake.hold();
  await r.wake.hold();
  assert.equal(asked, 1);
  assert.equal(r.wake.state(), 'on');
});

test('no support or a refusal says "off" and is not an error', async () => {
  const none = rig({ request: null });
  await none.wake.hold();
  assert.equal(none.wake.state(), 'off');
  const refused = rig({ request: async () => { throw new Error('NotAllowedError'); } });
  await refused.wake.hold();
  assert.equal(refused.wake.state(), 'off');
});

test('when the browser lets go (tab hidden) it says "off", and holds again when the tab is visible', async () => {
  const first = lock();
  const second = lock();
  const queue = [first, second];
  const r = rig({ request: async () => queue.shift() });
  await r.wake.hold();
  first.cb();
  assert.equal(r.wake.state(), 'off');
  await r.doc.listeners.get('visibilitychange')();
  assert.equal(r.wake.state(), 'on');
});

test('release lets go, forgets the listener and is quiet when called twice', async () => {
  const l = lock();
  const r = rig({ request: async () => l });
  await r.wake.hold();
  await r.wake.release();
  await r.wake.release();
  assert.equal(l.released, 1);
  assert.equal(r.doc.listeners.has('visibilitychange'), false);
});

test('a lock granted after the screen was left is let go at once', async () => {
  const l = lock();
  let grant;
  const r = rig({ request: () => new Promise((res) => { grant = () => res(l); }) });
  const pending = r.wake.hold();
  await r.wake.release();
  grant();
  await pending;
  assert.equal(l.released, 1);
  assert.equal(r.wake.state(), 'off');
});
