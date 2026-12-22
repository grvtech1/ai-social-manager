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
    restore: (hash) => { spy.restore.push(hash); win.location.hash = hash; }, // replaceState: the address goes back at once, with no event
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

// ---------- the walk back is NOT instant ----------
// In a browser history.go() lands later than any promise: the answer "Leave anyway" comes back as a resolved promise BEFORE the walk back has
// landed, so the first version set the address to the one the browser was still on (nothing happens), the walk then landed on the old page, and
// the move he agreed to never ran. These tests land the walk by hand (`land()`), after the answer; setting the same address does nothing, as in a browser.
async function lateRig() {
  const view = fakeView();
  const win = fakeWin('#/settings');
  const leave = createLeaveRegistry();
  const log = [];
  const spy = { traverse: [], goTo: [], restore: [], entry: 5, waiting: 0 };
  const page = (name) => async () => ({ mount: () => { log.push(`+${name}`); return () => log.push(`-${name}`); } });
  const router = createRouter({
    routes: { home: page('home'), settings: page('settings'), results: page('results') },
    view, win, onError: quiet, leave,
    index: () => spy.entry,
    traverse: (delta) => { spy.traverse.push(delta); spy.waiting += 1; },
    restore: (hash) => spy.restore.push(hash),
    goTo: (hash) => { spy.goTo.push(hash); if (win.location.hash !== hash) win.go(hash); },
  });
  await flush();
  log.length = 0;
  /** The browser finishes the walk back: the old entry (by default index 5, #/settings) is current again. */
  const land = (hash = '#/settings', entry = 5) => { spy.waiting = 0; spy.entry = entry; win.go(hash); };
  return { win, leave, log, spy, router, land };
}

test('"Leave anyway" said while the walk back is still travelling: when the walk has landed the router goes on to the page he chose, once', async () => {
  const { win, leave, log, spy, land } = await lateRig();
  let asks = 0;
  leave.set(() => { asks += 1; return Promise.resolve(true); });
  spy.entry = 4;
  win.go('#/results'); // Back
  await flush();       // the answer has come back; the walk back has not landed
  assert.deepEqual(spy.traverse, [1]);
  assert.deepEqual(log, [], 'the old page is still on screen');
  land();
  await flush();
  assert.deepEqual(log, ['-settings', '+results'], 'ends on the page he chose, the old page closed once');
  assert.equal(win.location.hash, '#/results');
  assert.equal(asks, 1, 'one question for the whole move');
  assert.ok(spy.goTo.length >= 1 && spy.goTo.every((h) => h === '#/results'));
  assert.equal(spy.traverse.length, 1, 'no second walk, no loop');
});

test('"Stay" said while the walk back is travelling: the page, its guard and its edits stay; the next move asks again', async () => {
  const { win, leave, log, spy, land } = await lateRig();
  let asks = 0;
  const guard = () => { asks += 1; return Promise.resolve(false); };
  leave.set(guard);
  spy.entry = 4;
  win.go('#/results');
  await flush();
  land();
  await flush();
  assert.deepEqual(log, [], 'nothing was destroyed or mounted');
  assert.equal(win.location.hash, '#/settings');
  assert.equal(leave.get(), guard, 'the guard is still registered');
  assert.deepEqual(spy.goTo, []);
  spy.entry = 4;
  win.go('#/results');
  await flush();
  assert.equal(asks, 2, 'the stay was not remembered as a yes');
});

test('a second Back while he is still being asked is undone and not asked about; the one yes ends on the first page he chose, once', async () => {
  const { win, leave, log, spy, land } = await lateRig();
  let asks = 0;
  let release;
  leave.set(() => { asks += 1; return new Promise((resolve) => { release = resolve; }); });
  spy.entry = 4;
  win.go('#/results');
  await flush();
  spy.entry = 3;
  win.go(''); // Back again, the question is still open
  await flush();
  assert.equal(asks, 1, 'no second question');
  assert.deepEqual(spy.traverse, [1, 2], 'the second move is walked back too');
  release(true);
  await flush();
  land(); // the browser has queued both walks and ends on the old entry
  await flush();
  assert.deepEqual(log, ['-settings', '+results'], 'the first page he chose, mounted once');
  assert.equal(win.location.hash, '#/results');
});

test('"Leave anyway" said after the walk back has landed still goes on at once (a slow question)', async () => {
  const { win, leave, log, land } = await lateRig();
  let release;
  leave.set(() => new Promise((resolve) => { release = resolve; }));
  win.go('#/results'); // a typed address: no Navigation API entry moved, the address is put back with replaceState
  await flush();
  land();
  await flush();
  assert.deepEqual(log, [], 'while he is asked the page stays');
  release(true);
  await flush();
  assert.deepEqual(log, ['-settings', '+results']);
});

test('stop() while the walk back is travelling: a yes that comes later, and the landing, do nothing', async () => {
  const { win, leave, log, spy, router, land } = await lateRig();
  let release;
  leave.set(() => new Promise((resolve) => { release = resolve; }));
  spy.entry = 4;
  win.go('#/results');
  await flush();
  router(); // the app is shutting down (or the router was replaced)
  release(true);
  land();
  await flush();
  assert.deepEqual(log, ['-settings'], 'only the stop closed the page; nothing was mounted');
  assert.deepEqual(spy.goTo, []);
});

test('a move he agreed to and then a new page: a leftover yes cannot move him again later', async () => {
  const { win, leave, log, spy, land } = await lateRig();
  leave.set(() => Promise.resolve(true));
  spy.entry = 4;
  win.go('#/results');
  await flush();
  land();
  await flush();
  assert.deepEqual(log, ['-settings', '+results']);
  const goTos = spy.goTo.length;
  win.go('#/home');
  await flush();
  assert.deepEqual(log, ['-settings', '+results', '-results', '+home']);
  assert.equal(spy.goTo.length, goTos, 'the old yes was used up');
});

// ---------- round 3: stale approval, a question that never ends, a stale yes ----------
test('P1: "Leave anyway" said when the browser is already on the chosen address (no hashchange will come): the page goes on, and no approval is left behind', async () => {
  const { win, leave, log, spy } = await lateRig();
  let asks = 0;
  leave.set(() => { asks += 1; return Promise.resolve(true); });
  win.go('#/results'); // a typed address: the address is already the new one, and nothing more will change it
  await flush();
  assert.deepEqual(log, ['-settings', '+results'], 'the yes is not lost');
  assert.equal(asks, 1);
  assert.deepEqual(spy.goTo, [], 'there was nothing to set');
  // The approval was used up: a later move to the same address is asked about again (a new page, a new guard).
  leave.clear();
  win.go('#/home');
  await flush();
  assert.deepEqual(log, ['-settings', '+results', '-results', '+home']);
  let asks2 = 0;
  leave.set(() => { asks2 += 1; return Promise.resolve(false); });
  win.go('#/results');
  await flush();
  assert.equal(asks2, 1, 'the new guard is asked: the old yes did not stay behind');
  assert.deepEqual(log, ['-settings', '+results', '-results', '+home'], 'and its stay kept the page');
});

test('P1: an approved move does not skip the question for the same address later (the approval is cleared when it is used)', async () => {
  const { win, leave, log, spy, land } = await lateRig();
  leave.set(() => Promise.resolve(true));
  spy.entry = 4;
  win.go('#/results');
  await flush();
  land();
  await flush();
  assert.deepEqual(log, ['-settings', '+results']);
  win.go('#/home'); // the Results page has no guard: a free move
  await flush();
  let asks = 0;
  leave.set(() => { asks += 1; return Promise.resolve(false); });
  win.go('#/results');
  await flush();
  assert.equal(asks, 1, 'asked again: the first yes was for one move only');
  assert.deepEqual(log, ['-settings', '+results', '-results', '+home']);
});

test('P2: a page whose question never ends and that is then closed (its guard removed) cannot hold the next page\'s questions', async () => {
  const { win, leave, log, spy } = await lateRig();
  let release;
  leave.set(() => new Promise((resolve) => { release = resolve; })); // an answer that never comes
  win.go('#/results');
  await flush();
  leave.clear(); // the page took its guard back: the router lets the next move through
  win.go('#/home');
  await flush();
  assert.deepEqual(log, ['-settings', '+home']);
  let asks = 0;
  let release2;
  leave.set(() => { asks += 1; return new Promise((resolve) => { release2 = resolve; }); });
  win.go('#/results');
  await flush();
  assert.equal(asks, 1, 'the new page is asked: the old question does not hold the lock');
  // The old page's answer finally comes: it is dropped, and it does not open the lock under the NEW question.
  release(true);
  await flush();
  assert.deepEqual(log, ['-settings', '+home'], 'a yes of a closed page moves nobody');
  const before = spy.restore.length;
  win.go('#/results?again=1');
  await flush();
  assert.equal(asks, 1, 'still one question at a time');
  assert.ok(spy.restore.length > before, 'the extra move was put back');
  release2(false);
});

test('P3: a stale "yes" (said while a walk back was travelling, then something else came first) does not move him later on a "stay"', async () => {
  const { win, leave, log, spy, land } = await lateRig();
  leave.set(() => Promise.resolve(true));
  spy.entry = 4;
  win.go('#/results');
  await flush();                // yes said; the walk back is still travelling
  win.go('#/settings/');        // something else lands first: the same page by another spelling, not the walk we asked for
  await flush();
  leave.set(() => false);       // now he is asked again, and this time the answer is "stay", at once
  spy.entry = 3;
  win.go('#/home');
  await flush();
  land();                       // the walk back for THIS move lands
  await flush();
  assert.deepEqual(log, [], 'he stays: the old yes is not used');
  assert.equal(win.location.hash, '#/settings');
});

test('P3: a yes is used once: after the walk back it moved him, a later "stay" with a walk back keeps him where he is', async () => {
  const { win, leave, log, spy, land } = await lateRig();
  leave.set(() => Promise.resolve(true));
  spy.entry = 4;
  win.go('#/results');
  await flush();
  land();
  await flush();
  assert.deepEqual(log, ['-settings', '+results']);
  win.go('#/home'); // free: the Results page has no guard
  await flush();
  leave.set(() => false);
  spy.entry = 4;
  win.go('#/results'); // Back to Results: "stay" at once, walked back
  await flush();
  land('#/home', 5);
  await flush();
  assert.deepEqual(log, ['-settings', '+results', '-results', '+home'], 'the first yes was not kept for this walk');
  assert.equal(win.location.hash, '#/home');
});

// Back to the page on screen while the next page is still loading (public/v5/core/router.js, the `opening` branch): the address of the page on screen is put back
// as its own, so a later move is asked about again and a refused move restores that page's address, not the one that never opened.
function gatedResults(log) {
  let loaded;
  const gate = new Promise((r) => { loaded = r; });
  return { loaded: () => loaded(), results: async () => { await gate; return { mount: () => { log.push('+results'); return () => log.push('-results'); } }; } };
}

test('back to the page on screen while the next page loads: a later move is asked about again and the address put back is that page', async () => {
  const late = [];
  const g = gatedResults(late);
  const { win, leave, log, spy } = await rig({ routes: { results: g.results } });
  const answers = [true, false];
  const asked = [];
  leave.set((q) => { asked.push(q.to); return answers.shift(); });
  win.go('#/results'); // Settings is clean: Results starts to load
  await flush();
  win.go('#/settings'); // back before it opened
  await flush();
  g.loaded();
  await flush();
  win.go('#/results'); // he edited Settings meanwhile: the guard says stay
  await flush();
  assert.deepEqual(asked, ['#/results', '#/results']);
  assert.deepEqual([...log, ...late], []);
  assert.equal(win.location.hash, '#/settings');
  assert.deepEqual(spy.restore, ['#/settings']);
});
