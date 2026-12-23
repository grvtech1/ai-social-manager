// App v5 Home: "Stop all posts" on the Safety screen's own controller, with a stand-in page: it asks first, one request however often he presses,
// it never releases a stop, and a press while the state is being read is not lost.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mountPosting } from '../public/v5/features/home/home.posting.js';

const flush = async () => { for (let i = 0; i < 20; i += 1) await Promise.resolve(); };

function page({ stopped = false } = {}) {
  const calls = [];
  let isStopped = stopped;
  const waiting = [];
  const hold = { reads: false };
  const answer = () => ({ ops: { emergencyStop: isStopped, paused: { worker: false, scheduler: false, paidGeneration: false, publishing: false } }, worker: { running: true, health: { ok: true } } });
  const request = async (method, path, body) => {
    calls.push([method, path, body]);
    if (method === 'POST') isStopped = body.on;
    if (method === 'GET' && hold.reads) await new Promise((go) => { waiting.push(go); });
    return answer();
  };
  const on = {};
  const slot = { innerHTML: '', contains: () => false, querySelector: () => null, addEventListener: (type, fn) => { on[type] = fn; }, removeEventListener() {} };
  let changes = 0;
  const posting = mountPosting({ slot, doc: { activeElement: null }, request, mode: () => 'publish_approved', onChange: () => { changes += 1; } });
  const press = (name) => on.click({ target: { closest: () => ({ dataset: { posting: name } }) } });
  return { calls, slot, posting, press, hold, waiting, key: (key) => on.keydown({ key, preventDefault() {} }), changes: () => changes, posts: () => calls.filter(([m]) => m === 'POST') };
}

test('Stop asks first; Cancel and Esc send nothing; the answer sends one request however often it is pressed', async () => {
  const p = page();
  p.posting.refresh();
  await flush();
  assert.match(p.slot.innerHTML, /Posting is on/);
  for (const leave of [() => p.press('cancel'), () => p.key('Escape')]) {
    p.press('stop');
    assert.match(p.slot.innerHTML, /role="alertdialog"/);
    leave();
    assert.doesNotMatch(p.slot.innerHTML, /role="alertdialog"/);
  }
  assert.deepEqual(p.posts(), []);
  p.press('stop');
  p.press('confirm');
  p.press('confirm');
  p.press('stop');
  await flush();
  assert.deepEqual(p.posts(), [['POST', '/api/ops/emergency-stop', { on: true }]]);
  assert.match(p.slot.innerHTML, /Posting is stopped/);
  assert.equal(p.posting.ops().stopped, true);
  assert.ok(p.changes() > 0, 'the card is drawn again');
});

test('when posting is already stopped, nothing on Home can release it', async () => {
  const p = page({ stopped: true });
  p.posting.refresh();
  await flush();
  p.press('stop');
  p.press('confirm');
  await flush();
  assert.deepEqual(p.posts(), []);
  assert.doesNotMatch(p.slot.innerHTML, /alertdialog/);
});

test('a press on Stop while the state is being read again opens the question as soon as it is read', async () => {
  const p = page();
  p.posting.refresh();
  await flush();
  p.hold.reads = true;
  p.posting.refresh();
  p.press('stop');
  assert.doesNotMatch(p.slot.innerHTML, /alertdialog/);
  p.waiting.forEach((go) => go());
  await flush();
  assert.match(p.slot.innerHTML, /alertdialog/);
});
