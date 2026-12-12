// Editor phase 2b: the Edit screen swaps to the take's light copy once the server has made it (public/v5/features/edit/edit.proxy.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { watchProxy, swapSource } from '../public/v5/features/edit/edit.proxy.js';

const settle = () => new Promise((r) => setImmediate(r));

function fakeTimers() {
  const due = [];
  return { setTimeout: (fn, ms) => { due.push({ fn, ms }); }, due, run: async () => { const d = due.splice(0); for (const x of d) x.fn(); await settle(); } };
}

class FakeVideo extends EventTarget {
  constructor() { super(); this.paused = true; this.currentTime = 0; this.src = '/files/uploads/take.mp4'; }
}

test('watchProxy: asks while the copy is being made, then hands over its address once', async () => {
  const timers = fakeTimers();
  const answers = [{ state: 'making' }, { state: 'making' }, { state: 'ready', url: '/files/media/take-proxies/ast_abc123.mp4' }];
  const asked = [];
  const used = [];
  watchProxy({ takeId: 'ast_abc123', ask: async (id) => { asked.push(id); return answers.shift(); }, use: (u) => used.push(u), timers });
  await settle();
  assert.deepEqual(timers.due.map((d) => d.ms), [4000]);
  await timers.run();
  await timers.run();
  assert.deepEqual(asked, ['ast_abc123', 'ast_abc123', 'ast_abc123']);
  assert.deepEqual(used, ['/files/media/take-proxies/ast_abc123.mp4']);
  assert.equal(timers.due.length, 0, 'no more asking once ready');
});

test('watchProxy: a short disk, a failure, an error or another site\'s address stops quietly; the original keeps playing', async () => {
  for (const answer of [{ state: 'skipped', reason: 'disk' }, { state: 'failed' }, { state: 'ready', url: 'https://evil.example/x.mp4' }, { state: 'ready', url: '/files/../secret' }, null]) {
    const timers = fakeTimers();
    const used = [];
    watchProxy({ takeId: 'ast_abc123', ask: async () => answer, use: (u) => used.push(u), timers });
    await settle();
    assert.deepEqual([used, timers.due.length], [[], 0], JSON.stringify(answer));
  }
  const timers = fakeTimers();
  watchProxy({ takeId: 'ast_abc123', ask: async () => { throw new Error('offline'); }, use: () => assert.fail('used'), timers });
  await settle();
  assert.equal(timers.due.length, 0);
});

test('watchProxy: gives up after its tries, and nothing happens after the screen is left', async () => {
  const timers = fakeTimers();
  let asks = 0;
  watchProxy({ takeId: 'ast_abc123', ask: async () => { asks += 1; return { state: 'making' }; }, use: () => assert.fail('used'), timers, tries: 3 });
  for (let i = 0; i < 5; i += 1) { await settle(); await timers.run(); }
  assert.equal(asks, 3);
  const stop = new AbortController();
  const t2 = fakeTimers();
  watchProxy({ takeId: 'ast_abc123', ask: async () => { stop.abort(); return { state: 'ready', url: '/files/media/take-proxies/ast_abc123.mp4' }; }, use: () => assert.fail('used after leaving'), timers: t2, signal: stop.signal });
  await settle();
});

test('swapSource: a paused video gets the copy at the same time; a playing one waits for its pause', () => {
  const v = new FakeVideo();
  v.currentTime = 12.4;
  swapSource(v, '/files/media/take-proxies/ast_abc123.mp4');
  assert.equal(v.src, '/files/media/take-proxies/ast_abc123.mp4');
  v.currentTime = 0; // a new source starts at 0
  v.dispatchEvent(new Event('loadedmetadata'));
  assert.equal(v.currentTime, 12.4);

  const p = new FakeVideo();
  p.paused = false;
  p.currentTime = 3;
  swapSource(p, '/files/media/take-proxies/ast_abc123.mp4');
  assert.equal(p.src, '/files/uploads/take.mp4', 'not while it plays');
  p.paused = true;
  p.currentTime = 5;
  p.dispatchEvent(new Event('pause'));
  assert.equal(p.src, '/files/media/take-proxies/ast_abc123.mp4');
  p.currentTime = 0;
  p.dispatchEvent(new Event('loadedmetadata'));
  assert.equal(p.currentTime, 5, 'where he paused');

  const own = new FakeVideo();
  own.currentTime = 9;
  swapSource(own, '/files/media/take-proxies/ast_abc123.mp4');
  own.currentTime = 2; // he clicked a word while the copy loaded
  own.dispatchEvent(new Event('seeking'));
  own.dispatchEvent(new Event('loadedmetadata'));
  assert.equal(own.currentTime, 2, 'his own seek wins');

  const broken = new FakeVideo();
  broken.currentTime = 6;
  swapSource(broken, '/files/media/take-proxies/ast_abc123.mp4');
  broken.currentTime = 0;
  broken.dispatchEvent(new Event('error'));
  assert.equal(broken.src, '/files/uploads/take.mp4', 'a copy that cannot play gives the original back');
  broken.dispatchEvent(new Event('loadedmetadata'));
  assert.equal(broken.currentTime, 6);

  const gone = new AbortController();
  const q = new FakeVideo();
  q.paused = false;
  swapSource(q, '/files/media/take-proxies/ast_abc123.mp4', gone.signal);
  gone.abort();
  q.dispatchEvent(new Event('pause'));
  assert.equal(q.src, '/files/uploads/take.mp4', 'no swap after the screen is left');
});
