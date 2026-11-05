// R4-V2 F2: the v2 router, without a browser and without packages (plan X13: v2 pure-logic modules import no DOM and no lib.js).
//  - route-parse.js : '#/name/rest?qs' parsing
//  - routes.js      : every row of plan section 2.4 (v1 hash -> v2 hash) and the legacy view each v2 route runs until it is rebuilt
//  - router.js      : the legacy adapter core, driven here with a fake page (destroy on leave, stale renders dropped, focus rules)
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/v2-route-parse.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { parseHash, formatHash } from '../public/v2/core/route-parse.js';
import { resolveHash, NAV, ROUTES } from '../public/v2/core/routes.js';
import { createRouter } from '../public/v2/core/router.js';
import { STRINGS as S } from '../public/v2/strings/en.js';

const PUBLIC = path.join(import.meta.dirname, '..', 'public');

// ── parsing ───────────────────────────────────────────────────────────────────

test('parseHash: #/name/rest?qs', () => {
  assert.deepEqual(parseHash('#/studio/abc?tab=qc'), { name: 'studio', rest: ['abc'], params: { tab: 'qc' } });
  assert.deepEqual(parseHash('#/videos/abc/edit?step=captions&x=1'), { name: 'videos', rest: ['abc', 'edit'], params: { step: 'captions', x: '1' } });
  assert.deepEqual(parseHash('#/x?a=b%20c'), { name: 'x', rest: [], params: { a: 'b c' } });
  assert.deepEqual(parseHash('#/studio/'), { name: 'studio', rest: [], params: {} }, 'a trailing slash is not an empty id');
});

test('parseHash: an empty hash is the home route; a plain fragment (skip link, in-page anchor) is not a route', () => {
  for (const empty of ['', '#', '#/', undefined, null]) assert.deepEqual(parseHash(empty), { name: '', rest: [], params: {} }, String(empty));
  for (const frag of ['#view', '#main', '#foo/bar', 'foo']) assert.equal(parseHash(frag), null, frag);
});

test('formatHash: the inverse of parseHash for what the table produces', () => {
  assert.equal(formatHash({ name: 'today' }), '#/today');
  assert.equal(formatHash({ name: 'videos', rest: ['abc', 'edit'], params: { step: 'cut' } }), '#/videos/abc/edit?step=cut');
  assert.equal(formatHash({ name: 'videos', rest: [], params: { view: 'schedule' } }), '#/videos?view=schedule');
  assert.equal(formatHash({ name: 'videos', rest: [], params: {} }), '#/videos');
});

// ── section 2.4: every v1 hash -> its v2 hash ─────────────────────────────────

const REDIRECTS = [
  // [v1 hash, v2 hash]
  ['', '#/today'],
  ['#/home', '#/today'],
  ['#/overview', '#/today'],
  ['#/studio', '#/videos'],
  ['#/studio/abc', '#/videos/abc'],
  ['#/studio/abc?tab=checks', '#/videos/abc?tab=checks'], // ?tab= kept where it matches a v2 tab
  ['#/studio/abc?tab=qc', '#/videos/abc'], // a v1-only tab name is dropped
  ['#/editor/abc', '#/videos/abc/edit'],
  ['#/editor/abc?step=captions', '#/videos/abc/edit?step=captions'],
  ['#/editor', '#/videos'],
  ['#/research', '#/ideas'],
  ['#/community', '#/inbox'],
  ['#/analytics', '#/stats'],
  ['#/analytics?tab=learning', '#/stats?tab=learning'],
  ['#/learning', '#/stats?tab=learning'],
  ['#/publishing', '#/settings/accounts'],
  ['#/operations', '#/settings/system'],
  ['#/setup', '#/settings'],
  ['#/nonsense', '#/today'],
  ['#/record/abc', '#/today'], // recording mode is P6.5; until it has a row the link falls back to Today
];

test('plan 2.4: each v1 hash redirects to its v2 hash', () => {
  for (const [from, to] of REDIRECTS) assert.deepEqual(resolveHash(from), { type: 'redirect', hash: to }, `${from || '(empty)'} -> ${to}`);
});

// 13 old Settings tabs -> 6 sections (accounts, brand, voice, ai, rules, system); Calendar is a page of its own since v6.
const SETTINGS_TABS = {
  connections: '#/settings/accounts', phone: '#/settings/accounts?tab=phone',
  creator: '#/settings/brand', memory: '#/settings/brand?tab=memory', theme: '#/settings/brand?tab=theme',
  production: '#/settings/voice',
  ai: '#/settings/ai', secrets: '#/settings/ai?tab=secrets', advanced: '#/settings/ai?tab=advanced',
  publishing: '#/settings/rules', 'comment-dm': '#/settings/rules?tab=comment-dm',
  operations: '#/settings/system',
  calendar: '#/calendar',
};

test('plan 2.4: #/setup?tab=<x> reaches one of the 6 sections for all 13 old tabs', () => {
  assert.equal(Object.keys(SETTINGS_TABS).length, 13, 'the 13 old Settings tabs');
  const src = fs.readFileSync(path.join(PUBLIC, 'js/views/setup.js'), 'utf8');
  const keys = src.match(/const TAB_KEYS = new Set\(\[([^\]]+)\]\)/)[1].match(/'[^']+'/g).map((s) => s.slice(1, -1));
  assert.deepEqual(Object.keys(SETTINGS_TABS).sort(), [...keys].sort(), 'same 13 keys as the v1 Settings page');
  for (const [tab, to] of Object.entries(SETTINGS_TABS)) assert.deepEqual(resolveHash(`#/setup?tab=${tab}`), { type: 'redirect', hash: to }, tab);
  assert.deepEqual(resolveHash('#/setup?tab=nonsense'), { type: 'redirect', hash: '#/settings' });
});

test('every redirect target is final: resolving it again is a route, never another redirect', () => {
  const targets = [...REDIRECTS.map(([, to]) => to), ...Object.values(SETTINGS_TABS)];
  for (const to of targets) assert.equal(resolveHash(to).type, 'route', to);
});

test('a fragment that is not a route is ignored, not sent to Today', () => {
  assert.deepEqual(resolveHash('#view'), { type: 'ignore' });
});

// ── the legacy view each v2 route runs until it is rebuilt ────────────────────

const LEGACY = [
  // [v2 hash, key, nav, view, rest, params]
  ['#/today', 'today', 'today', 'home', [], {}],
  ['#/videos', 'videos', 'videos', 'studio', [], {}],
  ['#/videos/abc', 'videos', 'videos', 'studio', ['abc'], {}],
  ['#/videos/abc?tab=checks', 'videos', 'videos', 'studio', ['abc'], { tab: 'checks' }],
  ['#/videos/abc/edit?step=cut', 'edit', 'videos', 'editor', ['abc'], { step: 'cut' }],
  ['#/videos?view=schedule', 'videos', 'videos', 'setup', [], { tab: 'calendar' }],
  ['#/calendar', 'calendar', 'calendar', 'setup', [], { tab: 'calendar' }], // v6: a page of its own; shows the v1 calendar until it is built
  ['#/automations', 'automations', 'automations', 'setup', [], { tab: 'operations' }], // v6: the system pill opens it; v1's System tab stands in
  ['#/media', 'media', 'videos', 'studio', [], {}], // v6: Media library is a sub-tab of Videos; the Videos tab stays current
  ['#/ideas', 'ideas', 'ideas', 'research', [], {}],
  ['#/inbox', 'inbox', 'inbox', 'setup', [], { tab: 'comment-dm' }],
  ['#/stats', 'stats', 'stats', 'analytics', [], {}],
  ['#/stats?tab=learning', 'stats', 'stats', 'analytics', [], { tab: 'learning' }],
  ['#/posts', 'posts', 'posts', 'posts', [], {}],
  ['#/posts/p1', 'posts', 'posts', 'posts', ['p1'], {}],
  ['#/settings', 'settings', 'settings', 'setup', [], {}],
  ['#/settings/accounts', 'settings', 'settings', 'setup', [], { tab: 'connections' }],
  ['#/settings/brand', 'settings', 'settings', 'setup', [], { tab: 'creator' }],
  ['#/settings/voice', 'settings', 'settings', 'setup', [], { tab: 'production' }],
  ['#/settings/ai', 'settings', 'settings', 'setup', [], { tab: 'ai' }],
  ['#/settings/rules', 'settings', 'settings', 'setup', [], { tab: 'publishing' }],
  ['#/settings/system', 'settings', 'settings', 'setup', [], { tab: 'operations' }],
  ['#/settings/rules?tab=comment-dm', 'settings', 'settings', 'setup', [], { tab: 'comment-dm' }],
  ['#/settings/accounts?tab=comment-dm', 'settings', 'settings', 'setup', [], { tab: 'connections' }], // a tab of another section is not honoured
];

test('each v2 route runs the legacy view the table names, with the arguments v1 gave it', () => {
  for (const [hash, key, nav, view, rest, params] of LEGACY) {
    const r = resolveHash(hash);
    assert.equal(r.type, 'route', hash);
    assert.deepEqual({ key: r.key, nav: r.nav, kind: r.kind, view: r.view, rest: r.rest, params: r.params }, { key, nav, kind: 'legacy', view, rest, params }, hash);
  }
});

test('an unknown Settings section falls back to #/settings', () => {
  assert.deepEqual(resolveHash('#/settings/bogus'), { type: 'redirect', hash: '#/settings' });
});

test('all 12 v1 routes resolve to a legacy view that exists (12 of 12), and #/learning too', () => {
  const appSrc = fs.readFileSync(path.join(PUBLIC, 'js/app.js'), 'utf8');
  const views = appSrc.match(/const VIEWS = \[([^\]]+)\]/)[1].match(/'[^']+'/g).map((s) => s.slice(1, -1));
  assert.equal(views.length, 12, 'v1 has 12 routable views');
  const sample = { studio: '#/studio/abc', editor: '#/editor/abc' };
  for (const v of [...views, 'learning']) {
    let r = resolveHash(sample[v] ?? `#/${v}`);
    if (r.type === 'redirect') r = resolveHash(r.hash);
    assert.equal(r.type, 'route', v);
    assert.ok(fs.existsSync(path.join(PUBLIC, 'js/views', `${r.view}.js`)), `#/${v} -> legacy view ${r.view}.js`);
  }
});

test('titles: every route has a plain English title; the editor keeps its own', () => {
  assert.equal(resolveHash('#/today').title, 'Today');
  assert.equal(resolveHash('#/videos/abc/edit').title, 'Edit video');
  assert.equal(resolveHash('#/posts').title, 'Image posts');
  assert.deepEqual(['#/calendar', '#/automations', '#/media'].map((h) => resolveHash(h).title), ['Calendar', 'Automations', 'Media library']);
});

// ── navigation (plan 2.1) ─────────────────────────────────────────────────────

test('NAV: the tab bar, the phone bar and the More sheet of the v6 design', () => {
  assert.deepEqual(NAV.map((n) => [n.key, n.hash, n.tab, n.phone]), [
    ['today', '#/today', '', 'bar'], ['videos', '#/videos', '', 'bar'], ['ideas', '#/ideas', '', 'bar'], ['inbox', '#/inbox', '', 'bar'],
    ['calendar', '#/calendar', 't-cal', 'more'], ['posts', '#/posts', 't-x', 'more'], ['stats', '#/stats', 't-x', 'more'], ['automations', '#/automations', 't-x', 'more'],
    ['media', '#/media', null, 'more'], ['settings', '#/settings', null, 'more'],
  ]);
  assert.deepEqual(NAV.filter((n) => n.gear).map((n) => n.key), ['settings'], 'Settings is the gear, not a tab');
  assert.deepEqual(NAV.filter((n) => n.tab !== null).map((n) => n.key), ['today', 'videos', 'ideas', 'inbox', 'calendar', 'posts', 'stats', 'automations'], 'the 8 tabs of the tab bar');
  assert.deepEqual(NAV.filter((n) => n.phone === 'bar').map((n) => n.key), ['today', 'videos', 'ideas', 'inbox'], 'the phone bar: 4 items + More');
  for (const n of NAV) assert.equal(resolveHash(n.hash).type, 'route', `${n.hash} is a route, not a redirect`);
  for (const n of NAV) assert.ok(S.nav[n.key], `a label for ${n.key}`);
});

test('ROUTES: adding a route is one row; every row names a title and a nav item', () => {
  const navKeys = new Set(NAV.map((n) => n.key));
  for (const row of ROUTES) {
    assert.ok(row.key && row.title, `row ${row.key}`);
    assert.ok(navKeys.has(row.nav), `row ${row.key} highlights a nav item`);
    assert.ok(row.kind === 'legacy' ? typeof row.legacy === 'function' : typeof row.load === 'function', `row ${row.key} is legacy or v2`);
  }
});

// ── the shell files, read as text (the rules of the F2 brief and plan X9, X13) ──

const V2 = path.join(PUBLIC, 'v2');
const read = (rel) => fs.readFileSync(path.join(V2, rel), 'utf8');
const walkJs = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walkJs(path.join(dir, e.name)) : e.name.endsWith('.js') ? [path.join(dir, e.name)] : []));
const indexHtml = read('index.html');

test('index.html: what the server and the v1 pages rely on', () => {
  assert.equal(indexHtml.split('__CSRF_TOKEN__').length - 1, 1, 'the placeholder appears once: the server replaces the first match only');
  assert.match(indexHtml, /<meta name="csrf-token" content="__CSRF_TOKEN__">/);
  assert.match(indexHtml, /<html lang="en" data-ds="2" data-look="reelpop">/, 'the look is a static default (Reel Pop); ds=2 is the legacy colour bridge');
  for (const id of ['announce-polite', 'alert-region', 'toasts', 'modal-root', 'view', 'tab-nav', 'pagebar', 'bottom-nav']) assert.match(indexHtml, new RegExp(`id="${id}"`), id);
  assert.match(indexHtml, /<main id="view" tabindex="-1">/);
  assert.match(indexHtml, /<link rel="stylesheet" href="\/v2\/css\/v2\.css">/);
  assert.match(indexHtml, /<script src="\/js\/theme-boot\.js"><\/script>/);
  assert.match(indexHtml, /<script type="module" src="\/v2\/app\.js"><\/script>/);
  assert.match(indexHtml, /class="skip"/, 'a skip link');
  assert.ok(indexHtml.indexOf('id="bottom-nav"') > indexHtml.indexOf('id="view"'), 'the bottom bar comes after <main> in the DOM');
});

test('index.html: exactly two live regions of its own, and <main> is not one', () => {
  assert.equal([...indexHtml.matchAll(/aria-live="/g)].length, 2);
  assert.match(indexHtml, /id="announce-polite"[^>]*aria-live="polite"/);
  assert.match(indexHtml, /id="alert-region"[^>]*role="alert"[^>]*aria-live="assertive"/);
  const main = indexHtml.match(/<main[^>]*>/)[0];
  assert.doesNotMatch(main, /aria-live|role=/);
  assert.equal([...indexHtml.matchAll(/\brole="(status|alert|log)"/g)].length, 1, 'only the assertive region has a live role; the toast region gets role=status from the router on legacy pages');
});

test('v2 files: no inline style, script or handler, no colour or px literal, no confirm()', () => {
  const files = [path.join(V2, 'index.html'), ...walkJs(V2)];
  const bad = [];
  const rules = [
    ['style attribute', /\sstyle\s*=/], ['<style> block', /<style[\s>]/], ['inline <script> block', /<script(?![^>]*\bsrc=)[^>]*>/],
    ['inline on*= handler', /\son[a-z]+\s*=\s*["']/], ["setAttribute('style')", /setAttribute\(\s*['"]style['"]/],
    ['hex colour', /#[0-9a-fA-F]{3,8}\b/], ['px literal', /\b\d+(\.\d+)?px\b/], ['confirm()', /\bconfirm\(/],
  ];
  for (const file of files) {
    const text = fs.readFileSync(file, 'utf8').replace(/<!--[\s\S]*?-->/g, '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    for (const [what, re] of rules) if (re.test(text)) bad.push(`${path.relative(V2, file)}: ${what}`);
  }
  assert.deepEqual(bad, []);
});

test('pure modules (routes, route-parse, router, a11y, strings) import neither lib.js nor dom.js (X13)', () => {
  for (const file of ['core/routes.js', 'core/route-parse.js', 'core/router.js', 'core/a11y.js', 'strings/en.js']) {
    const imports = [...read(file).matchAll(/^\s*import\s[^;]*?from\s+['"]([^'"]+)['"]/gm)].map((m) => m[1]);
    for (const spec of imports) assert.doesNotMatch(spec, /lib\.js$|dom\.js$/, `${file} imports ${spec}`);
  }
});

// ── the router core, driven with a fake page ──────────────────────────────────

const flush = () => new Promise((resolve) => setImmediate(resolve));
const deferred = () => { let resolve; const promise = new Promise((r) => { resolve = r; }); return { promise, resolve }; };

function fakePage() {
  const attrs = new Map();
  const el = {
    innerHTML: '',
    focused: 0,
    focus() { el.focused += 1; },
    setAttribute: (k, v) => attrs.set(k, String(v)),
    removeAttribute: (k) => attrs.delete(k),
    hasAttribute: (k) => attrs.has(k),
    getAttribute: (k) => attrs.get(k) ?? null,
    querySelector: () => null,
  };
  return el;
}

function harness({ views = {}, resolve } = {}) {
  const viewEl = fakePage();
  const state = { hash: '', replaced: [], loaded: [], routes: [], scrolled: 0, focusCalls: [] };
  const router = createRouter({
    viewEl,
    getHash: () => state.hash,
    replaceHash: (h) => { state.replaced.push(h); },
    loadLegacy: async (view) => { state.loaded.push(view); return views[view] ?? { render: () => null }; },
    onRoute: (r) => state.routes.push(r.key),
    focus: (el, r) => { state.focusCalls.push(r.kind); el.focus(); },
    scrollTop: () => { state.scrolled += 1; },
    ...(resolve ? { resolve } : {}),
  });
  const go = async (hash) => { state.hash = hash; await router.route(); };
  return { viewEl, state, go, router };
}

test('router: a legacy route imports the view and calls render(viewEl, rest, params), skeleton first', async () => {
  const calls = [];
  const { viewEl, go, state } = harness({ views: { studio: { render: (el, rest, params) => { calls.push({ rest, params, busy: el.getAttribute('aria-busy'), html: el.innerHTML }); el.innerHTML = 'STUDIO'; } } } });
  await go('#/videos/abc?tab=checks');
  assert.deepEqual(state.loaded, ['studio']);
  assert.deepEqual(calls[0].rest, ['abc']);
  assert.deepEqual(calls[0].params, { tab: 'checks' });
  assert.equal(calls[0].busy, 'true', 'busy while it loads');
  assert.match(calls[0].html, /skeleton/, 'the page shape shows while data loads');
  assert.doesNotMatch(calls[0].html, /role="status"/, 'the skeleton is not a third live region');
  assert.equal(viewEl.innerHTML, 'STUDIO');
  assert.equal(viewEl.hasAttribute('aria-busy'), false, 'busy ends when the view is drawn');
});

test('router: the previous view destroy() runs on leave, once, and a throwing destroy does not block the next page', async () => {
  let destroyed = 0;
  const first = { render: () => ({ destroy: () => { destroyed += 1; throw new Error('cleanup failed'); } }) };
  const { go, viewEl } = harness({ views: { home: first, research: { render: (el) => { el.innerHTML = 'IDEAS'; } } } });
  const errors = [];
  const realError = console.error;
  console.error = (...a) => errors.push(a);
  try {
    await go('#/today');
    await go('#/ideas');
  } finally { console.error = realError; }
  assert.equal(destroyed, 1);
  assert.equal(viewEl.innerHTML, 'IDEAS');
  assert.equal(errors.length, 1, 'the failed cleanup is logged, not swallowed');
});

test('router: a slow route never draws over a newer one, and its destroy() runs if it rendered late', async () => {
  const slow = deferred();
  let lateDestroy = 0;
  const { go, viewEl, state } = harness({
    views: {
      studio: { render: async (el) => { await slow.promise; el.innerHTML = 'SLOW'; return { destroy: () => { lateDestroy += 1; } }; } },
      research: { render: (el) => { el.innerHTML = 'FAST'; } },
    },
  });
  const first = go('#/videos');
  await flush();
  await go('#/ideas');
  assert.equal(viewEl.innerHTML, 'FAST');
  slow.resolve();
  await first;
  assert.equal(lateDestroy, 1, 'the stale render is cleaned up');
  assert.equal(state.routes.length, 2);
});

test('router: a v1 hash redirects (hash replaced, nothing drawn); a plain fragment is ignored', async () => {
  const { go, state, viewEl } = harness();
  await go('#/studio/abc');
  assert.deepEqual(state.replaced, ['#/videos/abc']);
  assert.equal(viewEl.innerHTML, '');
  await go('#view');
  assert.deepEqual(state.replaced, ['#/videos/abc'], 'the skip link does not redirect');
  assert.deepEqual(state.loaded, []);
});

test('router: a view that throws shows what happened and what to do, with the message escaped', async () => {
  const { go, viewEl } = harness({ views: { home: { render: () => { throw new Error('boom <img src=x onerror=alert(1)>'); } } } });
  await go('#/today');
  assert.match(viewEl.innerHTML, /Could not load this page/);
  assert.match(viewEl.innerHTML, /Reload the page/);
  assert.doesNotMatch(viewEl.innerHTML, /<img/);
  assert.match(viewEl.innerHTML, /&lt;img/);
  assert.equal(viewEl.hasAttribute('aria-busy'), false);
});

test('router: a view name that is not a plain file name is refused before any import', async () => {
  const viewEl = fakePage();
  const route = { type: 'route', key: 'x', nav: 'today', title: 'X', path: '#/x', kind: 'legacy', view: '../lib', rest: [], params: {} };
  const router = createRouter({ viewEl, getHash: () => '#/x', replaceHash() {}, resolve: () => route, focus() {}, scrollTop() {} });
  await router.route();
  assert.match(viewEl.innerHTML, /not a plain view name/, 'the default loader checks the name; public/js/lib.js exists, so only the check can stop this one');
});

test('router: a v2 row (load) is drawn with the same render(viewEl, rest, params) and destroy contract', async () => {
  let destroyed = 0;
  const rows = {
    '#/today': { type: 'route', key: 'today', nav: 'today', title: 'Today', path: '#/today', kind: 'v2', rest: [], params: { a: '1' }, load: async () => ({ render: (el, rest, params) => { el.innerHTML = `V2 ${JSON.stringify(params)}`; return { destroy: () => { destroyed += 1; } }; } }) },
    '#/ideas': { type: 'route', key: 'ideas', nav: 'ideas', title: 'Ideas', path: '#/ideas', kind: 'v2', rest: [], params: {}, load: async () => ({ render: () => null }) },
  };
  const { go, viewEl } = harness({ resolve: (h) => rows[h] });
  await go('#/today');
  assert.equal(viewEl.innerHTML, 'V2 {"a":"1"}');
  await go('#/ideas');
  assert.equal(destroyed, 1);
});

test('router: focus moves to the heading/view only after a navigation to a different page, never on first load or a query-only change', async () => {
  const { go, state, viewEl } = harness();
  await go('#/today');
  assert.equal(viewEl.focused, 0, 'first load keeps focus where it is (the skip link comes first)');
  assert.equal(state.scrolled, 0);
  await go('#/videos');
  assert.equal(viewEl.focused, 1);
  assert.deepEqual(state.focusCalls, ['legacy']);
  assert.equal(state.scrolled, 1);
  await go('#/videos?view=schedule');
  assert.equal(viewEl.focused, 1, 'same page, other query: focus stays');
  await go('#/videos/abc');
  assert.equal(viewEl.focused, 2);
});
