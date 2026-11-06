// R4-V2 wave-2 browser round 2 (B): the leave veto. Settings used to hold a change of address without a click with a CAPTURE hashchange listener
// on window, assuming it runs before the router's. In Chrome and Edge both listeners sit on the same target and run in the order they were
// added, so the router routed first, destroyed the page and the typed change was lost. The router now asks the page BEFORE it destroys or
// replaces anything: a page registers a leave guard (core/leave-guard.js), the router asks it on every change of address. Dependency-free:
// a fake window (hash, Navigation API index) and a fake view, no DOM.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRouter } from '../public/v2/core/router.js';
import { createLeaveRegistry, setLeaveGuard, leaveGuard } from '../public/v2/core/leave-guard.js';

const fakeView = () => {
  const attrs = new Map();
  return {
    innerHTML: '', attrs,
    setAttribute: (k, v) => attrs.set(k, v), removeAttribute: (k) => attrs.delete(k), hasAttribute: (k) => attrs.has(k), getAttribute: (k) => attrs.get(k) ?? null,
    replaceChildren(page) { this.child = page; this.innerHTML = ''; }, focus() {},
  };
};
const fakePage = () => ({ attrs: new Map(), setAttribute(k, v) { this.attrs.set(k, v); } });
const settle = () => new Promise((r) => setImmediate(r));

// '#/settings/voice' is a page that registers a guard; '#/videos', '#/ideas' and '#/today' are plain pages. '#top' is a fragment, not a route.
const ROWS = Object.freeze({
  '': { type: 'route', key: 'today', nav: 'today', title: 'Today', path: '#/today', kind: 'v2', rest: [], params: {} },
  '#/today': { type: 'route', key: 'today', nav: 'today', title: 'Today', path: '#/today', kind: 'v2', rest: [], params: {} },
  '#/settings/voice': { type: 'route', key: 'settings', nav: 'settings', title: 'Settings', path: '#/settings/voice', kind: 'v2', rest: ['voice'], params: {} },
  '#/settings/voice?tab=captions': { type: 'route', key: 'settings', nav: 'settings', title: 'Settings', path: '#/settings/voice', kind: 'v2', rest: ['voice'], params: { tab: 'captions' } },
  '#/videos': { type: 'route', key: 'videos', nav: 'videos', title: 'Videos', path: '#/videos', kind: 'v2', rest: [], params: {} },
  '#/ideas': { type: 'route', key: 'ideas', nav: 'ideas', title: 'Ideas', path: '#/ideas', kind: 'v2', rest: [], params: {} },
  '#/old': { type: 'redirect', hash: '#/videos' },
  '#top': { type: 'ignore' },
});

/**
 * A router on a fake window. `guard` is what the Settings page would register (set after the first route). The window records every history
 * move so a test can read what the router did to the address. `nav` switches the Navigation API on (an entry index) or off (null).
 */
function rig({ nav = false } = {}) {
  const leave = createLeaveRegistry();
  const log = [];
  const w = { hash: '#/today', index: nav ? 1 : null, replaced: [], restored: [], traversed: [], went: [], routes: [], destroyed: [], rendered: [] };
  const viewEl = fakeView();
  const router = createRouter({
    viewEl, leave,
    getHash: () => w.hash,
    replaceHash: (h) => { w.replaced.push(h); },
    resolve: (h) => ROWS[h] ?? ROWS[''],
    createPage: fakePage,
    onRoute: (r) => { w.routes.push(r.key); log.push(`route:${r.key}`); },
    focus() {}, scrollTop() {},
    // what the window does: the Navigation API entry index, history.go, replaceState, and a change of location.hash
    index: () => w.index,
    traverse: (delta) => { w.traversed.push(delta); log.push(`go(${delta})`); },
    restore: (h) => { w.restored.push(h); w.hash = h; log.push(`restore:${h}`); },
    goTo: (h) => { w.went.push(h); log.push(`goTo:${h}`); },
  });
  // the page loader: every route here is a v2 row whose module renders a page with a destroy()
  for (const row of Object.values(ROWS)) {
    if (row.type !== 'route') continue;
    row.load = async () => ({ render: async () => { w.rendered.push(row.key); return { destroy: () => { w.destroyed.push(row.key); log.push(`destroy:${row.key}`); } }; } });
  }
  // a hashchange: the browser has already moved (a push makes a new entry and index + 1)
  const navigate = async (hash, { push = true } = {}) => {
    w.hash = hash;
    if (nav && push) w.index += 1;
    await router.route();
  };
  return { w, leave, router, viewEl, log, navigate };
}

// a router that has already drawn the first page (#/today)
async function started(opts) {
  const r = rig(opts);
  await r.router.route();
  return r;
}

test('the guard is asked BEFORE the page is destroyed or replaced, and nothing happens to the page while the question is open', async () => {
  const r = await started();
  await r.navigate('#/settings/voice');
  let asked = null;
  let answer;
  r.leave.set((info) => { asked = { ...info, destroyedSoFar: [...r.w.destroyed], routesSoFar: [...r.w.routes] }; return new Promise((res) => { answer = res; }); });
  await r.navigate('#/videos');
  assert.deepEqual(asked, { from: '#/settings/voice', to: '#/videos', destroyedSoFar: ['today'], routesSoFar: ['today', 'settings'] }, 'asked with the address left and the address asked for, and the settings page was still alive');
  assert.deepEqual(r.w.destroyed, ['today'], 'the settings page is not destroyed while the question is open');
  assert.equal(r.w.routes.at(-1), 'settings', 'the page chrome (nav, title) was not switched');
  assert.equal(r.viewEl.hasAttribute('aria-busy'), false, 'no skeleton was drawn over the page');
  answer(false);
  await settle();
});

test('a veto leaves the page and the address untouched: the old address is put back (replaceState without the Navigation API), no second routing', async () => {
  const r = await started();
  await r.navigate('#/settings/voice?tab=captions');
  r.leave.set(() => Promise.resolve(false));
  await r.navigate('#/ideas');
  await settle();
  assert.deepEqual(r.w.restored, ['#/settings/voice?tab=captions'], 'the address that was open comes back, with its tab');
  assert.equal(r.w.hash, '#/settings/voice?tab=captions');
  assert.deepEqual(r.w.destroyed, ['today']);
  assert.deepEqual(r.w.rendered, ['today', 'settings'], 'the page was not drawn again');
  assert.deepEqual(r.w.routes, ['today', 'settings']);
  assert.deepEqual(r.w.went, [], 'staying goes nowhere');
});

test('an accept routes once: the router goes to the asked address and that one change of address is not asked about again', async () => {
  const r = await started();
  await r.navigate('#/settings/voice');
  let asked = 0;
  r.leave.set(() => { asked += 1; return Promise.resolve(true); });
  await r.navigate('#/videos');
  await settle();
  assert.deepEqual(r.w.went, ['#/videos'], 'it goes to the address that was asked for, once');
  assert.deepEqual(r.w.destroyed, ['today'], 'not destroyed yet: the move to the address comes as the next change');
  await r.navigate('#/videos'); // the hashchange our goTo causes
  assert.equal(asked, 1, 'the question was asked once');
  assert.deepEqual(r.w.destroyed, ['today', 'settings']);
  assert.deepEqual(r.w.routes, ['today', 'settings', 'videos']);
  assert.deepEqual(r.w.rendered, ['today', 'settings', 'videos'], 'the new page is drawn once');
});

test('with the Navigation API the move is walked back with history.go (every entry stays), and the walk back is not routed', async () => {
  const r = await started({ nav: true });
  await r.navigate('#/settings/voice'); // entry 2
  r.leave.set(() => Promise.resolve(false));
  await r.navigate('#/videos'); // a push: entry 3
  assert.deepEqual(r.w.traversed, [-1], 'one step back');
  assert.deepEqual(r.w.restored, [], 'no replaceState: no entry is overwritten');
  // the browser finishes the walk back: a hashchange to the old address, which the router must not route
  r.w.index = 2;
  await r.navigate('#/settings/voice', { push: false });
  await settle();
  assert.deepEqual(r.w.destroyed, ['today'], 'our own undo is not a navigation');
  assert.deepEqual(r.w.rendered, ['today', 'settings'], 'the page is not drawn again');
  assert.deepEqual(r.w.traversed, [-1], 'and the undo is not undone');
});

test('Back and Forward are walked the other way round', async () => {
  const back = await started({ nav: true });
  await back.navigate('#/settings/voice'); // entry 2
  back.leave.set(() => Promise.resolve(false));
  back.w.index = 1; // Back
  await back.navigate('#/today', { push: false });
  assert.deepEqual(back.w.traversed, [1], 'Back is undone with go(+1)');
  const forward = await started({ nav: true });
  await forward.navigate('#/settings/voice'); // entry 2
  forward.leave.set(() => Promise.resolve(false));
  forward.w.index = 3; // Forward
  await forward.navigate('#/videos', { push: false });
  assert.deepEqual(forward.w.traversed, [-1], 'Forward is undone with go(-1)');
});

test('one question at a time: a second change of address while the question is open asks nothing and is held too', async () => {
  const r = await started();
  await r.navigate('#/settings/voice');
  let asked = 0;
  let answer;
  r.leave.set(() => { asked += 1; return new Promise((res) => { answer = res; }); });
  await r.navigate('#/videos');
  await r.navigate('#/ideas');
  assert.equal(asked, 1);
  assert.deepEqual(r.w.restored, ['#/settings/voice', '#/settings/voice'], 'both moves are put back');
  answer(true);
  await settle();
  assert.deepEqual(r.w.went, ['#/videos'], 'the answer is for the first address asked for');
});

test('a guard that answers true at once costs nothing: no restore, no goTo, the router just routes', async () => {
  const r = await started({ nav: true });
  await r.navigate('#/settings/voice');
  let asked = 0;
  r.leave.set(() => { asked += 1; return true; });
  await r.navigate('#/videos');
  assert.equal(asked, 1);
  assert.deepEqual([r.w.traversed, r.w.restored, r.w.went], [[], [], []]);
  assert.deepEqual(r.w.routes, ['today', 'settings', 'videos']);
  assert.deepEqual(r.w.destroyed, ['today', 'settings']);
});

test('a guard that answers false at once is a veto with no question: the address is put back and the page stays', async () => {
  const r = await started();
  await r.navigate('#/settings/voice');
  r.leave.set(() => false);
  await r.navigate('#/videos');
  assert.deepEqual(r.w.restored, ['#/settings/voice']);
  assert.deepEqual(r.w.went, []);
  assert.deepEqual(r.w.destroyed, ['today']);
});

test('a guard that fails is a veto, not a crash: the page stays and nothing is lost', async () => {
  const r = await started();
  await r.navigate('#/settings/voice');
  const errors = [];
  const keep = console.error;
  console.error = (...a) => errors.push(a);
  try {
    r.leave.set(() => Promise.reject(new Error('dialog broke')));
    await r.navigate('#/videos');
    await settle();
    assert.deepEqual(r.w.destroyed, ['today']);
    assert.deepEqual(r.w.went, []);
    assert.equal(errors.length, 1);
    r.leave.set(() => { throw new Error('threw at once'); });
    await r.navigate('#/ideas');
    await settle();
    assert.deepEqual(r.w.destroyed, ['today'], 'a guard that throws also keeps the page');
  } finally {
    console.error = keep;
  }
});

test('no guard, a fragment link, and the very first route are never held', async () => {
  const r = rig();
  r.leave.set(() => { throw new Error('must not be asked'); });
  await r.navigate('#/today'); // the first route: nothing to leave
  r.leave.set(() => { throw new Error('must not be asked about a fragment'); });
  await r.navigate('#top');
  assert.deepEqual(r.w.destroyed, [], 'a fragment is not a navigation');
  r.leave.clear();
  await r.navigate('#/videos');
  assert.deepEqual(r.w.destroyed, ['today']);
});

test('the guard goes with the page: the router clears it when it destroys the page, and a stale off() cannot remove a newer guard', async () => {
  const r = await started();
  await r.navigate('#/settings/voice');
  const offFirst = r.leave.set(() => true);
  await r.navigate('#/videos');
  assert.equal(r.leave.get(), null, 'the old page is gone, so is its guard');
  const second = () => true;
  r.leave.set(second);
  offFirst(); // the old page's destroy() runs late
  assert.equal(r.leave.get(), second, 'the newer guard is still there');
});

test('a redirect on the way does not ask again after an accept', async () => {
  const r = await started();
  await r.navigate('#/settings/voice');
  let asked = 0;
  r.leave.set(() => { asked += 1; return Promise.resolve(true); });
  await r.navigate('#/old'); // an old address: the router redirects it to #/videos
  await settle();
  assert.deepEqual(r.w.went, ['#/old']);
  await r.navigate('#/old'); // the change our goTo causes: approved, then redirected
  assert.deepEqual(r.w.replaced, ['#/videos'], 'redirected');
  await r.navigate('#/videos'); // the change the redirect causes
  assert.equal(asked, 1, 'asked once for the whole move');
  assert.deepEqual(r.w.routes.at(-1), 'videos');
});

test('the shared registry (what pages use) has the same shape, and setLeaveGuard is its set', () => {
  assert.equal(typeof setLeaveGuard, 'function');
  const off = setLeaveGuard(() => true);
  assert.equal(typeof leaveGuard.get(), 'function');
  off();
  assert.equal(leaveGuard.get(), null);
});

test('app.js hands the shared registry to the router and no longer relies on a capture listener', async () => {
  const fs = await import('node:fs');
  const app = fs.readFileSync(new URL('../public/v2/app.js', import.meta.url), 'utf8');
  assert.match(app, /window\.addEventListener\('hashchange', \(\) => router\.route\(\)\)/);
  const save = fs.readFileSync(new URL('../public/v2/features/settings/settings-b.save.js', import.meta.url), 'utf8');
  assert.doesNotMatch(save, /addEventListener\('hashchange'/, 'settings-b.save.js no longer listens for hashchange');
});
