// R4-V2 F2: the v2 router, without a browser and without packages (plan X13: v2 pure-logic modules import no DOM and no lib.js).
//  - route-parse.js : '#/name/rest?qs' parsing
//  - routes.js      : every row of plan section 2.4 (v1 hash -> v2 hash), the v2 page each rebuilt route loads, and the legacy view the others still run
//  - router.js      : the legacy adapter core, driven here with a fake page (destroy on leave, stale renders dropped, focus rules)
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/v2-route-parse.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { parseHash, formatHash } from '../public/v2/core/route-parse.js';
import { resolveHash, NAV, ROUTES, makeNav } from '../public/v2/core/routes.js';
import { createRouter } from '../public/v2/core/router.js';
import { announce, focusHeading, restoreFocus } from '../public/v2/core/a11y.js';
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
  assert.equal(formatHash({ name: 'videos', rest: [], params: { stage: 'ready' } }), '#/videos?stage=ready');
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
];

test('plan 2.4: each v1 hash redirects to its v2 hash', () => {
  for (const [from, to] of REDIRECTS) assert.deepEqual(resolveHash(from), { type: 'redirect', hash: to }, `${from || '(empty)'} -> ${to}`);
});

// 13 old Settings tabs -> 6 sections (accounts, brand, voice, ai, rules, system); Calendar is a page of its own since v6.
const SETTINGS_TABS = {
  connections: '#/settings/accounts', phone: '#/settings/accounts?tab=phone',
  creator: '#/settings/brand', memory: '#/settings/brand?tab=memory', theme: '#/settings/brand?tab=theme',
  production: '#/settings/voice',
  ai: '#/settings/ai', secrets: '#/settings/ai?tab=secrets', advanced: '#/settings/system?tab=advanced', // advanced = backup and Kaggle (src/ops/health.js): System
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

test('R4-V2 F2 fix: the links the server builds (src/ops/health.js) reach the right Settings section and keep every other query key', () => {
  assert.deepEqual(resolveHash('#/setup?tab=production&section=voice'), { type: 'redirect', hash: '#/settings/voice?section=voice' });
  assert.deepEqual(resolveHash('#/setup?section=voice'), { type: 'redirect', hash: '#/settings?section=voice' });
  const healthSrc = fs.readFileSync(path.join(PUBLIC, '..', 'src', 'ops', 'health.js'), 'utf8');
  const links = [...healthSrc.matchAll(/'(#[/][^']+)'/g)].map((m) => m[1]);
  assert.ok(links.length >= 8, 'found the SOURCE_LINK table');
  for (const link of links) {
    const want = parseHash(link);
    let r = resolveHash(link);
    if (r.type === 'redirect') r = resolveHash(r.hash);
    assert.equal(r.type, 'route', link);
    // Wave 2: the Settings page is v2's own. The section is in the address (rest[0]); a tab that is not the section's first one rides in ?tab=.
    assert.deepEqual([r.key, r.kind], ['settings', 'v2'], `${link} opens the v2 Settings page`);
    const target = want.params.tab ? parseHash(SETTINGS_TABS[want.params.tab]) : null;
    if (target) {
      assert.deepEqual(r.rest, target.rest, `${link}: the section survives`);
      assert.equal(r.params.tab, target.params.tab, `${link}: a tab that is not the first of its section survives`);
    }
    for (const [k, v] of Object.entries(want.params)) if (k !== 'tab') assert.equal(r.params[k], v, `${link}: ${k} survives`);
  }
});

test('every redirect target is final: resolving it again is a route, never another redirect', () => {
  const targets = [...REDIRECTS.map(([, to]) => to), ...Object.values(SETTINGS_TABS)];
  for (const to of targets) assert.equal(resolveHash(to).type, 'route', to);
});

test('a fragment that is not a route is ignored, not sent to Today', () => {
  assert.deepEqual(resolveHash('#view'), { type: 'ignore' });
});

// ── what each route runs: a v2 page, or the legacy view it still uses ────────

// Wave 2: Today, Videos, Ideas, Inbox, Stats, Image posts and Settings are v2 pages. The video editor, Calendar, Automations and Media
// library are still v1 views inside the v2 frame. A v2 row hands its page the parts of the v2 address untouched: (rest, params).
const ROUTE_TABLE = [
  // [hash, key, nav, kind, view (legacy only), rest, params]
  ['#/today', 'today', 'today', 'v2', null, [], {}],
  ['#/videos', 'videos', 'videos', 'v2', null, [], {}],
  ['#/videos/abc', 'videos', 'videos', 'v2', null, ['abc'], {}],
  ['#/videos/abc?tab=checks', 'videos', 'videos', 'v2', null, ['abc'], { tab: 'checks' }],
  ['#/videos?view=schedule', 'videos', 'videos', 'v2', null, [], { view: 'schedule' }], // the Videos page has a schedule view of its own
  ['#/videos/abc/edit?step=cut', 'edit', 'videos', 'legacy', 'editor', ['abc'], { step: 'cut' }], // the editor stays v1 until E1
  ['#/videos/abc/tools', 'videos-tools', 'videos', 'v2', null, ['abc', 'tools'], {}], // More tools for one video (the older studio detail)
  ['#/videos/a%2Fb/tools', 'videos', 'videos', 'v2', null, ['a%2Fb', 'tools'], {}], // an id that is not one safe path part never reaches the bridge
  ['#/calendar', 'calendar', 'calendar', 'v2', null, [], {}],
  ['#/automations', 'automations', 'automations', 'v2', null, [], {}],
  ['#/media', 'media', 'videos', 'legacy', 'studio', [], {}], // v6: Media library is a sub-tab of Videos; the Videos tab stays current
  ['#/ideas', 'ideas', 'ideas', 'v2', null, [], {}],
  ['#/inbox', 'inbox', 'inbox', 'v2', null, [], {}],
  ['#/stats', 'stats', 'stats', 'v2', null, [], {}],
  ['#/stats?tab=learning', 'stats', 'stats', 'v2', null, [], { tab: 'learning' }],
  ['#/posts', 'posts', 'posts', 'v2', null, [], {}],
  ['#/posts/p1', 'posts', 'posts', 'v2', null, ['p1'], {}],
  ['#/settings', 'settings', 'settings', 'v2', null, [], {}],
  ['#/settings/accounts', 'settings', 'settings', 'v2', null, ['accounts'], {}],
  ['#/settings/brand', 'settings', 'settings', 'v2', null, ['brand'], {}],
  ['#/settings/voice', 'settings', 'settings', 'v2', null, ['voice'], {}],
  ['#/settings/ai', 'settings', 'settings', 'v2', null, ['ai'], {}],
  ['#/settings/rules', 'settings', 'settings', 'v2', null, ['rules'], {}],
  ['#/settings/system', 'settings', 'settings', 'v2', null, ['system'], {}],
  ['#/settings/rules?tab=comment-dm', 'settings', 'settings', 'v2', null, ['rules'], { tab: 'comment-dm' }],
  ['#/settings/system?tab=advanced', 'settings', 'settings', 'v2', null, ['system'], { tab: 'advanced' }],
  ['#/settings/voice?section=voice', 'settings', 'settings', 'v2', null, ['voice'], { section: 'voice' }], // R4-V2 F2 fix: other query keys reach the page
];

test('each route runs what the table names (a v2 page or a legacy view), with the arguments of its address', () => {
  for (const [hash, key, nav, kind, view, rest, params] of ROUTE_TABLE) {
    const r = resolveHash(hash);
    assert.equal(r.type, 'route', hash);
    assert.deepEqual({ key: r.key, nav: r.nav, kind: r.kind, view: r.view ?? null, rest: r.rest, params: r.params }, { key, nav, kind, view, rest, params }, hash);
    assert.equal(typeof r.load, kind === 'v2' ? 'function' : 'undefined', `${hash}: a v2 row loads a module, a legacy row names a view`);
  }
});

test('an unknown Settings section falls back to #/settings', () => {
  assert.deepEqual(resolveHash('#/settings/bogus'), { type: 'redirect', hash: '#/settings' });
});

test('wave 2: the v2 rows are exactly Today, Videos, Ideas, Inbox, Stats, Posts and Settings; the editor and Media stay legacy', () => {
  assert.deepEqual(ROUTES.filter((r) => r.kind === 'v2').map((r) => r.key).sort(), ['automations', 'calendar', 'ideas', 'ideas-tools', 'inbox', 'inbox-tools', 'make-3d', 'posts', 'posts-tools', 'record', 'series', 'settings', 'stats', 'today', 'videos', 'videos-tools']); // 1 Dec: + series (riso Phase 1, not in the menu yet)
  assert.deepEqual(ROUTES.filter((r) => r.kind === 'legacy').map((r) => r.key).sort(), ['edit', 'media']);
});

test('every v2 row loads features/<key>/<key>.route.js, which exists and exports render(); a ROUTE_ROW in it names the same key and nav (read as text: the pages import the DOM)', () => {
  for (const row of ROUTES.filter((r) => r.kind === 'v2' && !r.key.endsWith('-tools'))) {
    const file = /import\('\.\.\/features\/([\w-]+\/[\w.-]+\.js)'\)/.exec(String(row.load))?.[1];
    assert.equal(file, `${row.key}/${row.key}.route.js`, `${row.key}: load() is a literal import of its own route file`);
    const src = fs.readFileSync(path.join(PUBLIC, 'v2', 'features', file), 'utf8');
    assert.match(src, /export (async )?function render\(/, `${file} exports render`);
    const own = /ROUTE_ROW = Object\.freeze\(\{ key: '(\w+)', nav: '(\w+)'/.exec(src);
    if (own) assert.deepEqual([own[1], own[2]], [row.key, row.nav], `${file}: its own ROUTE_ROW names the same key and nav`);
  }
});

test('all 12 v1 routes resolve to a page that exists (12 of 12), and #/learning too', () => {
  const appSrc = fs.readFileSync(path.join(PUBLIC, 'js/app.js'), 'utf8');
  const views = appSrc.match(/const VIEWS = \[([^\]]+)\]/)[1].match(/'[^']+'/g).map((s) => s.slice(1, -1));
  assert.equal(views.length, 12, 'v1 has 12 routable views');
  const sample = { studio: '#/studio/abc', editor: '#/editor/abc' };
  for (const v of [...views, 'learning']) {
    let r = resolveHash(sample[v] ?? `#/${v}`);
    if (r.type === 'redirect') r = resolveHash(r.hash);
    assert.equal(r.type, 'route', v);
    if (r.kind === 'legacy') assert.ok(fs.existsSync(path.join(PUBLIC, 'js/views', `${r.view}.js`)), `#/${v} -> legacy view ${r.view}.js`);
    else assert.equal(typeof r.load, 'function', `#/${v} -> the v2 page ${r.key}`);
  }
});

test('titles: every route has a plain English title; the editor keeps its own', () => {
  assert.equal(resolveHash('#/today').title, 'Today');
  assert.equal(resolveHash('#/videos/abc/edit').title, 'Edit video');
  assert.equal(resolveHash('#/posts').title, 'Image posts');
  assert.deepEqual(['#/calendar', '#/automations', '#/media'].map((h) => resolveHash(h).title), ['Calendar', 'Automations', 'Media library']);
});

// ── navigation (plan 2.1) ─────────────────────────────────────────────────────

test('NAV: there is no "Media library" item (it only showed the Videos page); the address #/media still opens that page', () => {
  assert.equal(NAV.some((n) => n.key === 'media' || n.hash === '#/media'), false);
  assert.deepEqual(NAV.filter((n) => n.phone === 'more').map((n) => S.nav[n.key]), ['Calendar', 'Image posts', 'Stats', 'Automations', 'Settings']);
  assert.equal(resolveHash('#/media').type, 'route', 'an old bookmark still works');
});

test('NAV: the tab bar, the phone bar and the More sheet of the v6 design', () => {
  assert.deepEqual(NAV.map((n) => [n.key, n.hash, n.tab, n.phone]), [
    ['today', '#/today', '', 'bar'], ['videos', '#/videos', '', 'bar'], ['ideas', '#/ideas', '', 'bar'], ['inbox', '#/inbox', '', 'bar'],
    ['calendar', '#/calendar', 't-cal', 'more'], ['posts', '#/posts', 't-x', 'more'], ['stats', '#/stats', 't-x', 'more'], ['automations', '#/automations', 't-x', 'more'],
    ['settings', '#/settings', null, 'more'],
  ]);
  assert.deepEqual(NAV.filter((n) => n.gear).map((n) => n.key), ['settings'], 'Settings is the gear, not a tab');
  assert.deepEqual(NAV.filter((n) => n.tab !== null).map((n) => n.key), ['today', 'videos', 'ideas', 'inbox', 'calendar', 'posts', 'stats', 'automations'], 'the 8 tabs of the tab bar');
  assert.deepEqual(NAV.filter((n) => n.phone === 'bar').map((n) => n.key), ['today', 'videos', 'ideas', 'inbox'], 'the phone bar: 4 items + More');
  for (const n of NAV) assert.equal(resolveHash(n.hash).type, 'route', `${n.hash} is a route, not a redirect`);
  for (const n of NAV) assert.ok(S.nav[n.key], `a label for ${n.key}`);
});

test('ROUTES: adding a route is one row; every row names a title and a nav item', () => {
  // makeNav(true) adds the series item; a route may reference it when riso is on
  const navKeys = new Set([...NAV, ...makeNav(true)].map((n) => n.key));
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
  assert.equal([...indexHtml.matchAll(/\brole="(status|alert|log)"/g)].length, 2, 'the polite region is the role=status and the assertive region the role=alert; the toast region gets role=status from the router on legacy pages');
  assert.match(indexHtml, /id="announce-polite"[^>]*role="status"/);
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
    pageChild: null, // R4-V2 F2: what replaceChildren() attached (a v2-owned page container)
    replaceChildren(page) { el.pageChild = page; el.innerHTML = ''; },
  };
  return el;
}

// Wave 2 moved seven pages to v2. These tests are about the legacy adapter of the router, so by default they resolve an address the way
// the table did before: a v2 row is turned back into the v1 view it replaced (a test that wants a v2 row passes its own `resolve`).
const V1_VIEW = Object.freeze({ today: 'home', videos: 'studio', ideas: 'research', inbox: 'setup', stats: 'analytics', posts: 'posts', settings: 'setup' });
function legacyResolve(hash) {
  const r = resolveHash(hash);
  if (r.type !== 'route' || r.kind !== 'v2') return r;
  const { load, ...rest } = r;
  return { ...rest, kind: 'legacy', view: V1_VIEW[r.key] };
}

function harness({ views = {}, resolve = legacyResolve } = {}) {
  const viewEl = fakePage();
  const state = { hash: '', replaced: [], loaded: [], routes: [], scrolled: 0, focusCalls: [], pages: [] };
  const router = createRouter({
    viewEl,
    createPage: () => { const page = fakePage(); state.pages.push(page); return page; },
    getHash: () => state.hash,
    replaceHash: (h) => { state.replaced.push(h); },
    loadLegacy: async (view) => { state.loaded.push(view); return views[view] ?? { render: () => null }; },
    onRoute: (r) => state.routes.push(r.key),
    focus: (el, r) => { state.focusCalls.push(r.kind); el.focus(); },
    scrollTop: () => { state.scrolled += 1; },
    resolve,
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

function slowThenFast() {
  const slow = deferred();
  const seen = { lateDestroy: 0 };
  const h = harness({
    views: {
      studio: { render: async (el) => { await slow.promise; el.innerHTML = 'SLOW'; return { destroy: () => { seen.lateDestroy += 1; } }; } },
      research: { render: (el) => { el.innerHTML = 'FAST'; } },
    },
  });
  return { slow, seen, ...h };
}

test('router: a render that settles after a newer navigation is dropped: never kept as the current page, its destroy() runs once', async () => {
  const { go, state, seen, slow } = slowThenFast();
  const first = go('#/videos');
  await flush();
  await go('#/ideas');
  slow.resolve();
  await first;
  assert.equal(seen.lateDestroy, 1, 'the stale render is cleaned up');
  assert.equal(state.routes.length, 2);
  assert.deepEqual(state.focusCalls, [], 'the stale render moved no focus');
  await go('#/stats');
  assert.equal(seen.lateDestroy, 1, 'it was not kept as the page to close later');
});

test('router: KNOWN LIMIT, a legacy view that settles late still paints into #view itself', async () => {
  // Legacy views paint into #view themselves (and some check document.contains(...)); fixed per view when P4+ move them to v2-owned containers.
  const { go, viewEl, slow, seen } = slowThenFast();
  const first = go('#/videos');
  await flush();
  await go('#/ideas');
  assert.equal(viewEl.innerHTML, 'FAST');
  slow.resolve();
  await first;
  assert.equal(viewEl.innerHTML, 'SLOW', 'what the stale legacy view wrote stays; the router can only drop its result and close it');
  assert.equal(seen.lateDestroy, 1);
});

test('router: a v2-owned view renders into its own container, attached only while its route is current', async () => {
  const slow = deferred();
  let lateDestroy = 0;
  const rows = {
    '#/videos': { type: 'route', key: 'videos', nav: 'videos', title: 'Videos', path: '#/videos', kind: 'v2', rest: [], params: {}, load: async () => ({ render: async (el) => { await slow.promise; el.innerHTML = 'SLOW'; return { destroy: () => { lateDestroy += 1; } }; } }) },
    '#/ideas': { type: 'route', key: 'ideas', nav: 'ideas', title: 'Ideas', path: '#/ideas', kind: 'v2', rest: [], params: {}, load: async () => ({ render: (el) => { el.innerHTML = 'FAST'; } }) },
  };
  const { go, viewEl, state } = harness({ resolve: (h) => rows[h] });
  const first = go('#/videos');
  await flush();
  assert.equal(state.pages.length, 1, 'the slow view was handed a container of its own');
  assert.equal(viewEl.pageChild, null, 'and it is not on the screen while it renders');
  await go('#/ideas');
  assert.equal(viewEl.pageChild.innerHTML, 'FAST');
  slow.resolve();
  await first;
  assert.equal(viewEl.pageChild.innerHTML, 'FAST', 'the stale v2 view painted into a container nobody sees');
  assert.equal(state.pages[0].innerHTML, 'SLOW');
  assert.notEqual(viewEl.pageChild, state.pages[0]);
  assert.equal(lateDestroy, 1);
});

test('router: a v1 hash redirects (hash replaced, nothing drawn); once a page is drawn a plain fragment is ignored', async () => {
  const { go, state, viewEl } = harness();
  await go('#/studio/abc');
  assert.deepEqual(state.replaced, ['#/videos/abc']);
  assert.equal(viewEl.innerHTML, '');
  await go('#/videos/abc');
  assert.deepEqual(state.loaded, ['studio']);
  await go('#view');
  assert.deepEqual(state.replaced, ['#/videos/abc'], 'the skip link does not redirect');
  assert.deepEqual(state.loaded, ['studio'], 'and draws nothing');
});

test('router: R4-V2 F2 fix, a first load on a plain fragment (/#top) starts at Today instead of staying empty', async () => {
  const { go, state } = harness();
  await go('#top');
  assert.deepEqual(state.replaced, ['#/today'], 'nothing is drawn yet, so the fragment is a first load: go to Today');
  await go('#/today'); // the hashchange that replace causes
  assert.deepEqual(state.loaded, ['home']);
  await go('#top');
  assert.deepEqual(state.replaced, ['#/today'], 'a later fragment (the skip link, an anchor) is ignored');
  assert.deepEqual(state.loaded, ['home']);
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

test('router: a v2 row (load) is drawn with render(pageEl, rest, params) and the same destroy contract', async () => {
  let destroyed = 0;
  const rows = {
    '#/today': { type: 'route', key: 'today', nav: 'today', title: 'Today', path: '#/today', kind: 'v2', rest: [], params: { a: '1' }, load: async () => ({ render: (el, rest, params) => { el.innerHTML = `V2 ${JSON.stringify(params)}`; return { destroy: () => { destroyed += 1; } }; } }) },
    '#/ideas': { type: 'route', key: 'ideas', nav: 'ideas', title: 'Ideas', path: '#/ideas', kind: 'v2', rest: [], params: {}, load: async () => ({ render: () => null }) },
  };
  const { go, viewEl, state } = harness({ resolve: (h) => rows[h] });
  await go('#/today');
  assert.equal(viewEl.pageChild.innerHTML, 'V2 {"a":"1"}', 'the view drew into its own container, which is now the page');
  assert.equal(viewEl.pageChild.getAttribute('data-page'), 'today');
  assert.equal(state.pages.length, 1);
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
  await go('#/videos?stage=ready');
  assert.equal(viewEl.focused, 1, 'same page, other query: focus stays');
  await go('#/videos/abc');
  assert.equal(viewEl.focused, 2);
});

// ── a11y.js and the router's own focus and error announcement (R4-V2 F2 fix) ──

/** A page with just the live regions, by id. textContent writes are recorded so "cleared first" can be seen. */
function fakeRegions(ids) {
  const regions = {};
  for (const id of ids) {
    const writes = [];
    regions[id] = { writes, get textContent() { return writes.at(-1) ?? ''; }, set textContent(v) { writes.push(v); } };
  }
  return { regions, doc: { getElementById: (id) => regions[id] ?? null } };
}

function fakeFocusable({ connected = true } = {}) {
  const attrs = new Map();
  return { isConnected: connected, calls: [], attrs, focus(opts) { this.calls.push(opts); }, setAttribute: (k, v) => attrs.set(k, String(v)), hasAttribute: (k) => attrs.has(k) };
}

// R4-V2 B2 (a11y review item 13): announce() empties the region now and writes the sentence a moment later (a pause between the two is
// what makes a screen reader speak a repeated sentence again); these timers let a test be that moment.
function manualTimers() {
  const queue = new Map();
  let n = 0;
  return {
    setTimeout: (fn) => { n += 1; queue.set(n, fn); return n; },
    clearTimeout: (id) => { queue.delete(id); },
    flush: () => { for (const [id, fn] of [...queue]) { queue.delete(id); fn(); } },
  };
}

test('announce: polite and assertive go to their own regions, the region is emptied first, no page or region is a quiet false', () => {
  const { regions, doc } = fakeRegions(['announce-polite', 'alert-region']);
  const timers = manualTimers();
  assert.equal(announce('polite', '3 videos need you', doc, timers), true);
  assert.deepEqual(regions['announce-polite'].writes, [''], 'emptied now, at once');
  timers.flush();
  assert.deepEqual(regions['announce-polite'].writes, ['', '3 videos need you'], 'then written after a pause: a repeated sentence is read again');
  assert.equal(announce('assertive', 'Upload failed', doc, timers), true);
  timers.flush();
  assert.deepEqual(regions['alert-region'].writes, ['', 'Upload failed']);
  announce('polite', '3 videos need you', doc, timers);
  timers.flush();
  assert.deepEqual(regions['announce-polite'].writes, ['', '3 videos need you', '', '3 videos need you'], 'the same sentence again is emptied and written again');
  announce('polite', 'first', doc, timers);
  announce('polite', 'second', doc, timers);
  timers.flush();
  assert.equal(regions['announce-polite'].textContent, 'second', 'a newer sentence replaces one still waiting');
  assert.ok(!regions['announce-polite'].writes.includes('first'), 'the one that was waiting is never written');
  assert.equal(announce('polite', undefined, doc, timers), true);
  timers.flush();
  assert.equal(regions['announce-polite'].textContent, '', 'no text clears the region');
  assert.equal(announce('loud', 'x', doc), false, 'an unknown kind');
  assert.equal(announce('polite', 'x', { getElementById: () => null }), false, 'no such region');
  assert.equal(announce('polite', 'x', undefined), false, 'no page at all (Node)');
});

test('focusHeading: the h1 gets tabindex -1 and focus without scrolling; no h1 means the view itself; no view means false', () => {
  const h1 = fakeFocusable();
  const root = { ...fakeFocusable(), querySelector: (sel) => (sel === 'h1' ? h1 : null) };
  assert.equal(focusHeading(root), true);
  assert.equal(h1.attrs.get('tabindex'), '-1');
  assert.deepEqual(h1.calls, [{ preventScroll: true }]);
  assert.equal(root.calls.length, 0);
  h1.attrs.set('tabindex', '0');
  focusHeading(root);
  assert.equal(h1.attrs.get('tabindex'), '0', 'a tabindex the page chose is kept');
  const bare = { ...fakeFocusable(), querySelector: () => null };
  assert.equal(focusHeading(bare), true);
  assert.deepEqual(bare.calls, [{ preventScroll: true }]);
  assert.equal(focusHeading(null), false);
});

test('restoreFocus: back to the opener while it is still on the page, else to the heading', () => {
  const h1 = fakeFocusable();
  const root = { ...fakeFocusable(), querySelector: () => h1 };
  const opener = fakeFocusable();
  assert.equal(restoreFocus(opener, root), true);
  assert.deepEqual(opener.calls, [{ preventScroll: true }]);
  assert.equal(h1.calls.length, 0);
  const gone = fakeFocusable({ connected: false });
  assert.equal(restoreFocus(gone, root), true);
  assert.equal(gone.calls.length, 0);
  assert.deepEqual(h1.calls, [{ preventScroll: true }]);
  assert.equal(restoreFocus(null, root), true);
  assert.equal(h1.calls.length, 2);
});

test('router: the default focus puts a legacy page on the view and a v2 page on its heading, scrolling nowhere', async () => {
  const h1 = fakeFocusable();
  const viewEl = { ...fakePage(), focusArgs: [], querySelector: (sel) => (sel === 'h1' ? h1 : null) };
  viewEl.focus = (opts) => { viewEl.focusArgs.push(opts); };
  const v2 = { kind: 'v2', load: async () => ({ render: () => null }) };
  const rows = {
    '#/today': { type: 'route', key: 'today', nav: 'today', title: 'Today', path: '#/today', kind: 'legacy', view: 'home', rest: [], params: {} },
    '#/videos': { type: 'route', key: 'videos', nav: 'videos', title: 'Videos', path: '#/videos', rest: [], params: {}, ...v2 },
    '#/ideas': { type: 'route', key: 'ideas', nav: 'ideas', title: 'Ideas', path: '#/ideas', kind: 'legacy', view: 'research', rest: [], params: {} },
  };
  let hash = '#/today';
  const router = createRouter({ viewEl, getHash: () => hash, replaceHash() {}, loadLegacy: async () => ({ render: () => null }), createPage: () => fakePage(), resolve: (h) => rows[h], scrollTop() {} });
  await router.route();
  hash = '#/videos';
  await router.route();
  assert.deepEqual(h1.calls, [{ preventScroll: true }], 'v2 page: the heading');
  assert.equal(h1.attrs.get('tabindex'), '-1');
  assert.equal(viewEl.focusArgs.length, 0);
  hash = '#/ideas';
  await router.route();
  assert.deepEqual(viewEl.focusArgs, [{ preventScroll: true }], 'legacy page: the view itself');
});

test('router: a page that fails to load is announced to the assertive region as well as shown', async () => {
  const { regions, doc } = fakeRegions(['announce-polite', 'alert-region']);
  globalThis.document = doc; // announce() looks the regions up on the page
  try {
    const { go, viewEl } = harness({ views: { home: { render: () => { throw new Error('the API is down'); } } } });
    await go('#/today');
    assert.match(viewEl.innerHTML, /the API is down/);
    await new Promise((resolve) => { setTimeout(resolve, 120); }); // R4-V2 B2: announce() writes its sentence ~50 ms after it empties the region
    assert.equal(regions['alert-region'].textContent, 'Could not load this page. the API is down');
    assert.equal(regions['announce-polite'].writes.length, 0, 'nothing goes to the polite region');
  } finally {
    delete globalThis.document;
  }
});
