// App v5 P1A: the v5 router's pure part. Only Home exists in this PR: an empty hash, #/home and any unknown route open Home;
// a plain fragment (the skip link "#view") is not a route.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolveRoute, createRouter, movedHash } from '../public/v5/core/router.js';
import { ROUTES } from '../public/v5/core/routes.js';
import { GROUP_IDS, resolveTarget } from '../public/v5/features/settings/settings.model.js';

const known = ['home'];

test('empty hash and #/home are Home', () => {
  for (const h of ['', '#', '#/', '#/home']) assert.deepEqual(resolveRoute(h, known), { name: 'home', rest: [], params: {} }, h);
});

test('an unknown route falls back to Home; its parts are kept', () => {
  assert.equal(resolveRoute('#/post/abc', known).name, 'home');
  assert.deepEqual(resolveRoute('#/home?x=1', known).params, { x: '1' });
});

test('the app knows #/post/<id>: the Post screen, with the video id as its first part', async () => {
  const { ROUTES } = await import('../public/v5/core/routes.js');
  const names = Object.keys(ROUTES);
  assert.ok(names.includes('home') && names.includes('post'), names.join(','));
  assert.deepEqual(resolveRoute('#/post/cnt_abc', names), { name: 'post', rest: ['cnt_abc'], params: {} });
  assert.deepEqual(resolveRoute('#/post/', names).rest, [], 'no id: the screen says so');
  assert.equal(typeof ROUTES.post, 'function', 'loaded only when opened');
});

test('P1C: the app knows #/edit/<id>: the Edit screen, loaded only when opened', async () => {
  const { ROUTES } = await import('../public/v5/core/routes.js');
  const names = Object.keys(ROUTES);
  assert.deepEqual(resolveRoute('#/edit/cnt_abc', names), { name: 'edit', rest: ['cnt_abc'], params: {} });
  assert.equal(typeof ROUTES.edit, 'function');
});

test('P1B: the app knows #/script/<id>: the Script screen, loaded only when opened', async () => {
  const { ROUTES } = await import('../public/v5/core/routes.js');
  const names = Object.keys(ROUTES);
  assert.deepEqual(resolveRoute('#/script/cnt_abc', names), { name: 'script', rest: ['cnt_abc'], params: {} });
  assert.equal(typeof ROUTES.script, 'function');
});

test('Results has its own lazy route', async () => {
  const { ROUTES } = await import('../public/v5/core/routes.js');
  assert.deepEqual(resolveRoute('#/results', Object.keys(ROUTES)), { name: 'results', rest: [], params: {} });
  assert.equal(typeof ROUTES.results, 'function');
});

test('Settings has its own lazy route: #/settings no longer falls back to Home, and its group and field are kept', async () => {
  const { ROUTES } = await import('../public/v5/core/routes.js');
  const names = Object.keys(ROUTES);
  assert.deepEqual(resolveRoute('#/settings', names), { name: 'settings', rest: [], params: {} });
  assert.deepEqual(resolveRoute('#/settings/voice?field=production.editorCards', names), { name: 'settings', rest: ['voice'], params: { field: 'production.editorCards' } });
  assert.equal(typeof ROUTES.settings, 'function', 'loaded only when opened');
  assert.equal(resolveRoute('#/settings', known).name, 'home', 'with the old list of one route it still falls back');
});

test('a fragment that is not a route is left alone (null)', () => {
  assert.equal(resolveRoute('#view', known), null);
});

// ---- createRouter with a fake window and a fake view (no DOM needed) ----

const tick = () => new Promise((r) => setTimeout(r, 0));
const flush = async () => { for (let i = 0; i < 5; i += 1) await tick(); };

function fakeView() {
  const attrs = new Map([['aria-busy', 'true']]);
  const button = { handlers: {}, addEventListener(type, fn) { this.handlers[type] = fn; } };
  return {
    innerHTML: '',
    button,
    setAttribute: (k, v) => attrs.set(k, v),
    removeAttribute: (k) => attrs.delete(k),
    hasAttribute: (k) => attrs.has(k),
    querySelector: (sel) => (sel === 'button' ? button : null),
  };
}

function fakeWin(hash = '') {
  const listeners = {};
  const win = {
    reloads: 0,
    location: { hash, reload() { win.reloads += 1; } },
    addEventListener: (type, fn) => { listeners[type] = fn; },
    removeEventListener: (type) => { delete listeners[type]; },
    go(next) { win.location.hash = next; listeners.hashchange?.(); },
  };
  return win;
}

const quiet = () => {};

test('a route that fails to mount shows a short message and Reload, and the page is no longer busy', async () => {
  const view = fakeView();
  const win = fakeWin();
  createRouter({ routes: { home: async () => ({ mount: async () => { throw new Error('boom'); } }) }, view, win, onError: quiet });
  await flush();
  assert.equal(view.hasAttribute('aria-busy'), false);
  assert.match(view.innerHTML, /could not open/i);
  assert.match(view.innerHTML, /<button[^>]*>Reload<\/button>/);
  assert.doesNotMatch(view.innerHTML, /onclick|style=/i);
  view.button.handlers.click();
  assert.equal(win.reloads, 1);
});

test('a route whose import fails shows the same message', async () => {
  const view = fakeView();
  createRouter({ routes: { home: async () => { throw new Error('404 module'); } }, view, win: fakeWin(), onError: quiet });
  await flush();
  assert.equal(view.hasAttribute('aria-busy'), false);
  assert.match(view.innerHTML, /Reload/);
});

test('going to the route already shown does not mount it again', async () => {
  const view = fakeView();
  const win = fakeWin();
  let mounts = 0;
  createRouter({ routes: { home: async () => ({ mount: async () => { mounts += 1; return () => {}; } }) }, view, win, onError: quiet });
  await flush();
  win.go('#preflight'); // a fragment: ignored
  win.go('');           // Back to Home: the same route
  win.go('#/home');
  await flush();
  assert.equal(mounts, 1);
});

test('a navigation that is no longer current runs its own cleanup and does not replace the current one', async () => {
  const view = fakeView();
  const win = fakeWin('#/slow');
  let releaseSlow;
  const log = [];
  const routes = {
    slow: async () => ({ mount: () => new Promise((r) => { releaseSlow = () => r(() => log.push('slow cleanup')); }) }),
    home: async () => ({ mount: async () => () => log.push('home cleanup') }),
  };
  const stop = createRouter({ routes, view, win, onError: quiet });
  await flush();
  win.go('#/home'); // a newer navigation while slow is still mounting
  await flush();
  releaseSlow();
  await flush();
  assert.deepEqual(log, ['slow cleanup']);
  stop();
  assert.deepEqual(log, ['slow cleanup', 'home cleanup']);
});

// Found by the Accounts and Keys browser run: he leaves Settings for Results and, while Results is still on its way, goes back to Settings (Back, or a link). The address said Settings
// but the screen showed Results, because the router returned early for "the page already shown" without cancelling the page that was opening (v5 main bumped the turn first).
function gated() {
  let open;
  const gate = new Promise((r) => { open = r; });
  return { gate, open };
}

test('going back to the page on screen while another page is still loading cancels that page: the screen stays on the page the address names', async () => {
  const view = fakeView();
  const win = fakeWin('#/home');
  const loading = gated();
  const log = [];
  const routes = {
    home: async () => ({ mount: async () => { log.push('home mount'); return () => log.push('home cleanup'); } }),
    results: async () => { await loading.gate; return { mount: async () => { log.push('results mount'); return () => log.push('results cleanup'); } }; },
  };
  const stop = createRouter({ routes, view, win, onError: quiet });
  await flush();
  win.go('#/results'); // Results starts to load (its code is not here yet)
  await flush();
  win.go('#/home'); // he goes back before it opened: the page on screen is the page he wants
  await flush();
  loading.open();
  await flush();
  assert.deepEqual(log, ['home mount'], 'Results never mounts and Home is not torn down');
  win.go('#/results'); // and a later real move to Results still works
  await flush();
  assert.deepEqual(log, ['home mount', 'home cleanup', 'results mount']);
  stop();
});

test('going back to the page that was just torn down (the next page is already mounting) opens that page again and drops the one that was mounting', async () => {
  const view = fakeView();
  const win = fakeWin('#/home');
  let releaseResults;
  const log = [];
  const routes = {
    home: async () => ({ mount: async () => { log.push('home mount'); return () => log.push('home cleanup'); } }),
    results: async () => ({ mount: () => new Promise((r) => { log.push('results mount'); releaseResults = () => r(() => log.push('results cleanup')); }) }),
  };
  const stop = createRouter({ routes, view, win, onError: quiet });
  await flush();
  win.go('#/results'); // Results is mounting: Home is already torn down
  await flush();
  win.go('#/home');
  await flush();
  releaseResults();
  await flush();
  assert.deepEqual(log, ['home mount', 'home cleanup', 'results mount', 'home mount', 'results cleanup']);
  stop();
  assert.deepEqual(log.slice(-1), ['home cleanup']);
});

// The app's own messages (Telegram, the health page, the brief) still use the older screens' names. With the new screens as the default,
// a phone that taps one of them must land on the same thing, not on Home.
const MOVED = [
  ['#/research', '#/ideas'], ['#/community', '#/comments'], ['#/analytics', '#/results'], ['#/operations', '#/settings/operations'],
  ['#/studio', '#/videos'], ['#/studio/vid_12', '#/takes/vid_12'], ['#/setup', '#/settings'], ['#/setup?tab=publishing', '#/settings/accounts'],
  ['#/setup?tab=ai', '#/settings/ai'], ['#/setup?tab=advanced', '#/settings/system'], ['#/setup?tab=production&section=voice', '#/settings/voice'],
];

test('the router rewrites an older address before it opens the screen', async () => {
  const win = { location: { hash: '#/research' }, addEventListener() {}, removeEventListener() {} };
  const view = { innerHTML: '', setAttribute() {}, removeAttribute() {}, focus() {}, querySelector: () => null, replaceChildren() {} };
  const seen = [];
  const page = (name) => async () => ({ mount() { seen.push(name); } });
  const stop = createRouter({ routes: { home: page('home'), ideas: page('ideas') }, view, win, restore: (hash) => { seen.push(hash); win.location.hash = hash; } });
  await new Promise((done) => setTimeout(done, 20));
  stop();
  assert.deepEqual(seen, ['#/ideas', 'ideas']);
});

test('a link with an older name is moved to the screen that shows the same thing', () => {
  for (const [old, now] of MOVED) assert.equal(movedHash(old), now, old);
  for (const h of ['', '#view', '#/home', '#/videos', '#/settings/ai', '#/nothing', '#/studio/../x']) {
    if (h !== '#/studio/../x') assert.equal(movedHash(h), null, h);
    else assert.equal(movedHash(h), '#/videos', h);
  }
  for (const [, now] of MOVED) {
    const [name, group] = now.slice(2).split('/');
    assert.ok(Object.hasOwn(ROUTES, name), name);
    if (name === 'settings' && group) assert.ok(GROUP_IDS.includes(group), group);
  }
});

test('the Backup and the Kaggle warnings each open their own card', () => {
  const links = readFileSync(new URL('../src/ops/health.js', import.meta.url), 'utf8');
  for (const [source, group, field] of [['backup', 'operations', 'backups'], ['kaggle', 'accounts', 'kaggle_api_token']]) {
    const link = links.match(new RegExp(`\\b${source}: '([^']+)'`))[1];
    const shown = resolveRoute(movedHash(link), Object.keys(ROUTES));
    assert.deepEqual(resolveTarget(shown.rest, shown.params), { group, field }, link);
  }
});

test('every in-app link the server writes opens a screen that exists', () => {
  const files = ['../src/ops/health.js', '../src/notify/big-story.js', '../src/notify/messages.js', '../src/planning/brief.js'];
  const links = files.flatMap((f) => readFileSync(new URL(f, import.meta.url), 'utf8').match(/#\/[a-z]+(\/|\?[a-z=&]+)?/g) ?? []);
  assert.ok(links.length > 8, 'the links were found');
  for (const link of links) {
    const hash = link.endsWith('/') ? `${link}vid_1` : link;
    const shown = resolveRoute(movedHash(hash) ?? hash, Object.keys(ROUTES));
    if (hash !== '#/home') assert.notEqual(shown.name, 'home', link);
  }
});
