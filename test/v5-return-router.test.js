// App v5 (UI3 U1a): the router with the new address shape of a Settings link that carries a return target:
//   #/settings/reel-engine?field=engineReels.shotPromotion&back=%23%2Fmake%2Fcnt_x1%3Fshot%3Dl3%26n%3D3
// The query must not break the route name, the route key, the "same address is not a move" comparison, the leave question (from / to are the
// whole addresses), the undo of a refused move (Back, Forward) or the mount of the page that is returned to (it gets ?shot=).
// Browser only (not provable here): that the real history entry really comes back after history.go / replaceState.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRouter, resolveRoute } from '../public/v5/core/router.js';
import { createLeaveRegistry } from '../public/v2/core/leave-guard.js';
import { ROUTES } from '../public/v5/core/routes.js';
import { withReturn, makeReturn } from '../public/v5/core/return-target.js';

const tick = () => new Promise((r) => setTimeout(r, 0));
const flush = async () => { for (let i = 0; i < 6; i += 1) await tick(); };
const quiet = () => {};
const BACK = makeReturn({ route: 'make', id: 'cnt_x1', shot: 'l3', n: 3 });
const SETTINGS = withReturn('#/settings/reel-engine?field=engineReels.shotPromotion', BACK);
const MAKE = '#/make/cnt_x1?shot=l3';
const MAKE_PLAIN = '#/make/cnt_x1';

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
    go(next) { win.location.hash = next; listeners.hashchange?.(); },
  };
  return win;
}

/** A router on the Make screen of video cnt_x1 (shot 3 chosen), which then follows the link to Settings. */
async function rig({ start = MAKE } = {}) {
  const view = fakeView();
  const win = fakeWin(start);
  const leave = createLeaveRegistry();
  const log = [];
  const mounted = [];
  const spy = { traverse: [], restore: [], goTo: [], entry: 5 };
  const page = (name) => async () => ({ mount: (_view, route) => { log.push(`+${name}`); mounted.push({ name, route }); return () => log.push(`-${name}`); } });
  const router = createRouter({
    routes: { home: page('home'), make: page('make'), settings: page('settings'), results: page('results') },
    view, win, onError: quiet, leave,
    index: () => spy.entry,
    traverse: (delta) => spy.traverse.push(delta),
    restore: (hash) => { spy.restore.push(hash); win.location.hash = hash; },
    goTo: (hash) => { spy.goTo.push(hash); win.go(hash); },
  });
  await flush();
  return { view, win, leave, log, mounted, spy, router };
}

test('resolveRoute: the return query leaves the route name and the field alone; the value comes back whole (decoded once)', () => {
  const known = Object.keys(ROUTES);
  const r = resolveRoute(SETTINGS, known);
  assert.equal(r.name, 'settings');
  assert.deepEqual(r.rest, ['reel-engine']);
  assert.deepEqual(r.params, { field: 'engineReels.shotPromotion', back: BACK });
  assert.equal(resolveRoute('#/settings', known).name, 'settings');
  assert.equal(resolveRoute('#/settings?back=%23%2Fhome', known).name, 'settings', 'a query on the bare Settings address');
  assert.deepEqual(resolveRoute(MAKE, known), { name: 'make', rest: ['cnt_x1'], params: { shot: 'l3' } });
  assert.equal(resolveRoute('#/settings?back=%23%2Fnope%2Fx', known).name, 'settings');
});

test('the route key sees the return value: the same field with another shot is another address, the same address is the same page', async () => {
  const { win, log, mounted } = await rig({ start: SETTINGS });
  assert.deepEqual(log, ['+settings']);
  assert.equal(mounted[0].route.params.back, BACK);
  win.go(SETTINGS); // the very same address: not a move, nothing is destroyed or mounted
  await flush();
  assert.deepEqual(log, ['+settings']);
  win.go(withReturn('#/settings/reel-engine?field=engineReels.shotPromotion', makeReturn({ route: 'make', id: 'cnt_x1', shot: 'l5', n: 5 })));
  await flush();
  assert.deepEqual(log, ['+settings', '-settings', '+settings'], 'a different return target is a different page state');
  assert.equal(mounted[1].route.params.back, '#/make/cnt_x1?shot=l5&n=5');
});

test('following the link from Make: Make is torn down, Settings mounts with the return value in its route', async () => {
  const { win, log, mounted } = await rig();
  assert.deepEqual(log, ['+make']);
  assert.deepEqual(mounted[0].route.params, { shot: 'l3' });
  win.go(SETTINGS);
  await flush();
  assert.deepEqual(log, ['+make', '-make', '+settings']);
  assert.equal(mounted[1].route.name, 'settings');
  assert.equal(mounted[1].route.params.back, BACK);
});

test('going back to the shot: the page that is returned to is mounted once, with ?shot= in its route', async () => {
  const { win, log, mounted } = await rig({ start: SETTINGS });
  win.go(MAKE);
  await flush();
  assert.deepEqual(log, ['+settings', '-settings', '+make']);
  assert.deepEqual(mounted[1].route, { name: 'make', rest: ['cnt_x1'], params: { shot: 'l3' } });
});

test('the leave question gets the whole addresses; "stay" puts the whole old address back (the encoded value is not changed)', async () => {
  const { win, leave, log, spy } = await rig({ start: SETTINGS });
  const asked = [];
  leave.set((ask) => { asked.push(ask); return false; });
  win.go(MAKE);
  await flush();
  assert.deepEqual(asked, [{ from: SETTINGS, to: MAKE }]);
  assert.deepEqual(log, ['+settings'], 'nothing was destroyed or mounted');
  assert.deepEqual(spy.restore, [SETTINGS]);
  assert.equal(win.location.hash, SETTINGS);
});

test('a yes after a question goes to the return address exactly once, with no second question', async () => {
  const { win, leave, log, spy } = await rig({ start: SETTINGS });
  const asked = [];
  leave.set((ask) => { asked.push(ask); return Promise.resolve(true); });
  win.go(MAKE);
  await flush();
  assert.equal(asked.length, 1);
  assert.deepEqual(log, ['+settings', '-settings', '+make']);
  assert.deepEqual(spy.goTo, [MAKE]);
});

test('Back with a guard that says stay: the history walks back and forth again to the same whole address, nothing remounts', async () => {
  const { win, leave, log, spy } = await rig({ start: SETTINGS });
  leave.set(() => false);
  spy.entry = 4; // he pressed Back: the browser is one entry earlier
  win.go(MAKE_PLAIN);
  await flush();
  assert.deepEqual(spy.traverse, [1], 'one step forward undoes the Back');
  assert.deepEqual(log, ['+settings']);
  win.go(SETTINGS); // the walk has landed on the address we left
  await flush();
  assert.deepEqual(log, ['+settings'], 'the landing is not a move and nothing is mounted');
});

test('Forward onto Settings with the return query is an ordinary move: the page before it is asked, then Settings mounts with its value', async () => {
  const { win, leave, log, mounted } = await rig();
  const asked = [];
  leave.set((ask) => { asked.push(ask); return true; });
  win.go(SETTINGS);
  await flush();
  assert.deepEqual(asked, [{ from: MAKE, to: SETTINGS }]);
  assert.deepEqual(log, ['+make', '-make', '+settings']);
  assert.equal(mounted.at(-1).route.params.back, BACK);
});

test('a plain fragment (the skip link) on the Settings page with the return query is not a move', async () => {
  const { win, leave, log } = await rig({ start: SETTINGS });
  const asked = [];
  leave.set((ask) => { asked.push(ask); return false; });
  win.go('#view');
  await flush();
  assert.deepEqual(asked, []);
  assert.deepEqual(log, ['+settings']);
});

test('an unknown screen in the address is still Home, with or without a query (the router is unchanged for it)', async () => {
  const { win, log } = await rig({ start: SETTINGS });
  win.go('#/nope?back=%23%2Fhome');
  await flush();
  assert.deepEqual(log, ['+settings', '-settings', '+home']);
});
