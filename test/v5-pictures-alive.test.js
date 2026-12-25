// UI3 step 9 (review 2): a reply that arrives after he left the page must not paint it over the next page (the router reuses one view element).
import test from 'node:test';
import assert from 'node:assert/strict';
import { whileAlive } from '../public/v5/features/pictures/picture.alive.js';

test('whileAlive runs the function while the page is there and does nothing once its signal is aborted', () => {
  const stop = new AbortController();
  const seen = [];
  const paint = whileAlive(stop.signal, (x) => { seen.push(x); return 'drawn'; });
  assert.equal(paint(1), 'drawn');
  stop.abort();
  assert.equal(paint(2), undefined);
  assert.deepEqual(seen, [1]);
});

test('a flow that finishes after the page is gone draws nothing: its onChange is the guarded paint', async () => {
  const { createFlow } = await import('../public/v5/features/pictures/picture.flow.js');
  const stop = new AbortController();
  const drawn = [];
  const paint = whileAlive(stop.signal, (st) => drawn.push(st.busy));
  let release;
  const held = new Promise((r) => { release = r; });
  const detail = { id: 'ip_x', title: 'T', state: 'review', spec: { slides: [{}, {}, {}] }, slideFiles: [1, 2, 3].map((n) => ({ n, jpg: `/files/p/ip_x/${n}.jpg` })), slideText: [], caption: 'c', renderIssues: [], job: null, instagram: { ready: true, missing: [] }, facebook: { ready: true, missing: [] }, publishMissing: [], publishLive: [], publishUnconfirmed: [], publishNotes: {} };
  const flow = createFlow({ calls: { approve: () => held }, detail: () => detail, reload: async () => {}, onChange: paint });
  const pressed = flow.press('approve');
  assert.deepEqual(drawn, ['approve'], 'while he is on the page it is drawn');
  stop.abort();
  release({});
  await pressed;
  assert.deepEqual(drawn, ['approve'], 'after he left nothing is drawn, so no dialog can open on the next page');
});
