// App v5 (UI3 Settings fix round, F3): the v5 router asks the page on screen before it leaves it, the same contract as v2's router
// (public/v2/core/leave-guard.js). Back, Forward, repeated Back, a typed address, a search link: the page may veto; "stay" keeps the page and
// puts the old address back, "leave" goes on exactly once, one question at a time. A plain fragment (skip link, #preflight) is not asked.
// Browser only (not provable here): that the real history entry really comes back after history.go / replaceState.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRouter } from '../public/v5/core/router.js';
import { createLeaveRegistry } from '../public/v2/core/leave-guard.js';

const tick = () => new Promise((r) => setTimeout(r, 0));
const flush = async () => { for (let i = 0; i < 6; i += 1) await tick(); };
const quiet = () => {};

function fakeView() {
  const attrs = new Map();
  return { innerHTML: '', setAttribute: (k, v) => attrs.set(k, v), removeAttribute: (k) => attrs.delete(k), hasAttribute: (k) => attrs.has(k), querySelector: () => null };
}

function fakeWin(hash) {
  const listeners = {};
  const win = {
    location: { hash },
    addEventListener: (type, fn) => { listeners[type] = fn; },
    removeEventListener: (type) => { delete listeners[type]; },
    listening: () => Object.keys(listeners).length,
    go(next) { win.location.hash = next; listeners.hashchange?.(); },
  };
  return win;
}

/** A router on the Settings page (hash #/settings, history entry 5) with spies for every way the router moves the browser. */
async function rig({ routes = {} } = {}) {
  const view = fakeView();
  const win = fakeWin('#/settings');
  const leave = createLeaveRegistry();
  const log = [];
  const spy = { traverse: [], restore: [], goTo: [], entry: 5 };
  const page = (name) => async () => ({ mount: () => { log.push(`+${name}`); return () => log.push(`-${name}`); } });
  const router = createRouter({
    routes: { home: page('home'), settings: page('settings'), results: page('results'), ...routes },
    view, win, onError: quiet, leave,
    index: () => spy.entry,
    traverse: (delta) => spy.traverse.push(delta),
    restore: (hash) => spy.restore.push(hash),
    goTo: (hash) => { spy.goTo.push(hash); win.go(hash); },
  });
  await flush();
  assert.deepEqual(log, ['+settings'], 'the page is on screen first');
  log.length = 0;
  return { view, win, leave, log, spy, router };
}

test('no page asked for a guard: Back and links go on as before', async () => {
  const { win, log, spy } = await rig();
  win.go('#/results');
  await flush();
  assert.deepEqual(log, ['-settings', '+results']);
  assert.deepEqual([spy.restore, spy.traverse, spy.goTo], [[], [], []]);
});

test('a guard that answers true lets the page go, with no undo', async () => {
  const { win, leave, log, spy } = await rig();
  leave.set(() => true);
  win.go('#/results');
  await flush();
  assert.deepEqual(log, ['-settings', '+results']);
  assert.deepEqual(spy.restore, []);
});

test('typing a new address with a guard that says stay: nothing is destroyed or mounted, and the old address is put back', async () => {
  const { win, leave, log, spy } = await rig();
  const asked = [];
  leave.set((ask) => { asked.push(ask); return false; });
  win.go('#/results');
  await flush();
  assert.deepEqual(log, [], 'neither cleanup nor mount ran');
  assert.deepEqual(asked, [{ from: '#/settings', to: '#/results' }]);
  assert.deepEqual(spy.restore, ['#/settings'], 'the same history entry gets its address back');
  assert.deepEqual(spy.traverse, []);
});

test('Back (the browser moved one entry back) with a "stay" answer walks forward again; the walk is not a navigation and nobody is asked twice', async () => {
  const { win, leave, log, spy } = await rig();
  let asks = 0;
  leave.set(() => { asks += 1; return false; });
  spy.entry = 4; // the browser went back one entry
  win.go('');    // the older entry is Home (empty hash)
  await flush();
  assert.deepEqual(spy.traverse, [1], 'Forward by one entry puts the page back');
  assert.deepEqual(spy.restore, []);
  spy.entry = 5;
  win.go('#/settings'); // the hashchange of our own walk
  await flush();
  assert.equal(asks, 1, 'the walk back was not asked about');
  assert.deepEqual(log, [], 'the page was never touched');
});

test('Forward is walked back the other way (history.go by minus the distance)', async () => {
  const { win, leave, spy } = await rig();
  leave.set(() => false);
  spy.entry = 7; // two entries forward
  win.go('#/results');
  await flush();
  assert.deepEqual(spy.traverse, [-2]);
});

test('a question he answers "leave": the move is undone first, then made exactly once, and the guard is not asked again for that move', async () => {
  const { win, leave, log, spy } = await rig();
  let release;
  let asks = 0;
  leave.set(() => { asks += 1; return new Promise((resolve) => { release = resolve; }); });
  win.go('#/results');
  await flush();
  assert.deepEqual(log, [], 'while the question is open the page stays');
  assert.deepEqual(spy.restore, ['#/settings']);
  release(true);
  await flush();
  assert.deepEqual(spy.goTo, ['#/results'], 'one move, made by the router after the yes');
  assert.deepEqual(log, ['-settings', '+results']);
  assert.equal(asks, 1, 'that move was not asked about a second time');
});

test('a question he answers "stay": the page stays, nothing is made, and the next move asks again', async () => {
  const { win, leave, log, spy } = await rig();
  let asks = 0;
  leave.set(() => { asks += 1; return Promise.resolve(false); });
  win.go('#/results');
  await flush();
  assert.deepEqual(spy.goTo, []);
  assert.deepEqual(log, []);
  win.go('#/results');
  await flush();
  assert.equal(asks, 2, 'the question is not remembered as a yes');
});

test('repeated Back while a question is open: one question at a time, every extra move is undone', async () => {
  const { win, leave, log, spy } = await rig();
  let release;
  let asks = 0;
  leave.set(() => { asks += 1; return new Promise((resolve) => { release = resolve; }); });
  spy.entry = 4;
  win.go('');
  await flush();
  spy.entry = 5;
  win.go('#/settings'); // our own walk forward
  await flush();
  spy.entry = 4;
  win.go('');           // Back again while the first question is still open
  await flush();
  assert.equal(asks, 1, 'no second question');
  assert.deepEqual(spy.traverse, [1, 1], 'the extra move is walked back too');
  assert.deepEqual(log, []);
  release(false);
  await flush();
  assert.deepEqual(spy.goTo, []);
});

test('a guard that throws, or a question that fails, counts as stay', async () => {
  const { win, leave, log } = await rig();
  const was = console.error;
  console.error = quiet;
  try {
    leave.set(() => { throw new Error('boom'); });
    win.go('#/results');
    await flush();
    leave.set(() => Promise.reject(new Error('boom')));
    win.go('#/results');
    await flush();
  } finally {
    console.error = was;
  }
  assert.deepEqual(log, []);
});

test('a plain fragment (the skip link, #preflight) is not a move: nobody is asked and nothing is undone', async () => {
  const { win, leave, log, spy } = await rig();
  let asks = 0;
  leave.set(() => { asks += 1; return false; });
  win.go('#preflight');
  win.go('#view');
  await flush();
  assert.equal(asks, 0);
  assert.deepEqual(log, []);
  assert.deepEqual([spy.restore, spy.traverse], [[], []]);
});

test('going to the address already shown is not a move: no question', async () => {
  const { win, leave, spy } = await rig();
  let asks = 0;
  leave.set(() => { asks += 1; return false; });
  win.go('#/settings');
  await flush();
  assert.equal(asks, 0);
  assert.deepEqual(spy.restore, []);
});

test('the page takes its guard with it: after it is gone the next page is not asked about', async () => {
  const { win, leave, log } = await rig();
  leave.set(() => true);
  win.go('#/results');
  await flush();
  assert.equal(leave.get(), null, 'the old page\'s guard is cleared when it is destroyed');
  leave.set(() => false); // the new page's own guard
  win.go('#/home');
  await flush();
  assert.deepEqual(log, ['-settings', '+results'], 'the new page vetoed the move to Home');
});

test('a slow module: a move that is no longer current mounts nothing, and the page is mounted once', async () => {
  let releaseResults;
  const mounted = [];
  const { win, leave, log } = await rig({
    routes: {
      results: () => new Promise((resolve) => { releaseResults = () => resolve({ mount: () => { mounted.push('results'); return () => {}; } }); }),
      home: async () => ({ mount: () => { mounted.push('home'); return () => {}; } }),
    },
  });
  leave.set(() => true);
  win.go('#/results'); // the module is still loading
  await flush();
  win.go('');          // a newer move: Home
  await flush();
  releaseResults();
  await flush();
  assert.deepEqual(mounted, ['home'], 'only the newest move mounts, once');
  assert.deepEqual(log, ['-settings']);
});

test('stop() removes the listener and a late "leave" answer goes nowhere', async () => {
  const { win, leave, spy, router } = await rig();
  let release;
  leave.set(() => new Promise((resolve) => { release = resolve; }));
  win.go('#/results');
  await flush();
  router();
  assert.equal(win.listening(), 0);
  release(true);
  await flush();
  assert.deepEqual(spy.goTo, []);
});

test('by default the router asks the one shared registry that the older save guard (setLeaveGuard) writes to, with no wiring in between', async () => {
  const { setLeaveGuard, leaveGuard } = await import('../public/v2/core/leave-guard.js');
  const view = fakeView();
  const win = fakeWin('#/settings');
  const log = [];
  const page = (name) => async () => ({ mount: () => { log.push(`+${name}`); return () => log.push(`-${name}`); } });
  createRouter({ routes: { home: page('home'), settings: page('settings'), results: page('results') }, view, win, onError: quiet });
  await flush();
  const asked = [];
  const off = setLeaveGuard((ask) => { asked.push(ask); return false; });
  try {
    win.go('#/results');
    await flush();
    assert.deepEqual(asked, [{ from: '#/settings', to: '#/results' }]);
    assert.deepEqual(log, ['+settings'], 'the page stayed');
  } finally {
    off();
    leaveGuard.clear();
  }
});
