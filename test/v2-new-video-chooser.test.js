// What came with the New video window: the Series tab, the 3D page, the Riso switch. The window itself: v2-new-video-choices.test.js.
//
// Tests are written first (RED), then implemented (GREEN). Pure logic and dialog structure
// are covered here; browser/focus tests live in v2-shell-browser.test.js.
//
// Run (from the worktree):
//   TEMP='C:\Users\Gaurav\Documents\ai-social-manager\.worktrees\suite-tmp' node \
//     --disable-warning=ExperimentalWarning --import ./test/env.mjs --test \
//     test/v2-new-video-chooser.test.js

import test from 'node:test';
import assert from 'node:assert/strict';
import { shellDocument, press, FakeEvent, FakeElement } from './v2-fake-dom.mjs';

// Allow innerHTML on FakeElement (same patch as series-file-panel.test.js)
Object.defineProperty(FakeElement.prototype, 'innerHTML', {
  set(v) { this.html = String(v); },
  get() { return this.html ?? ''; },
  configurable: true,
});

const { doc, view } = shellDocument();
globalThis.document = doc;
globalThis.window = globalThis;
globalThis.location = { hash: '#/today' };
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.CustomEvent = class CustomEvent extends FakeEvent {
  constructor(type, init = {}) { super(type, init); this.detail = init.detail ?? null; }
};

// ── 1. makeNav: Series item present only when riso is on ─────────────────────────────────────────

test('makeNav(false) returns NAV without a series item', async () => {
  const { makeNav, NAV } = await import('../public/v2/core/routes.js');
  const nav = makeNav(false);
  assert.ok(!nav.some((n) => n.key === 'series'), 'series absent when risoReels off');
  assert.deepEqual(nav, NAV, 'makeNav(false) equals NAV');
});

test('makeNav(true) returns a nav that includes the series item', async () => {
  const { makeNav } = await import('../public/v2/core/routes.js');
  const nav = makeNav(true);
  const seriesItem = nav.find((n) => n.key === 'series');
  assert.ok(seriesItem, 'series item present when risoReels on');
  assert.equal(seriesItem.hash, '#/series');
  assert.ok(seriesItem.icon, 'series item has an icon');
});

test('makeNav(true) still ends with the settings gear item', async () => {
  const { makeNav } = await import('../public/v2/core/routes.js');
  const nav = makeNav(true);
  const last = nav.at(-1);
  assert.ok(last.gear, 'last item is still the gear (settings)');
});

// ── 2. railNav accepts navItems override ──────────────────────────────────────────────────────────

test('railNav({ navItems }) uses the provided nav list, not the module-level NAV', async () => {
  const { railNav } = await import('../public/v2/ui/shell/rail.js');
  const { makeNav } = await import('../public/v2/core/routes.js');
  const withSeries = makeNav(true);
  const html = railNav({ navItems: withSeries });
  assert.ok(html.includes('data-nav="series"'), 'series tab rendered when navItems includes it');
  const without = makeNav(false);
  const html2 = railNav({ navItems: without });
  assert.ok(!html2.includes('data-nav="series"'), 'series absent when navItems excludes it');
});

test('railNav({}) without navItems renders the same as before (backward compat)', async () => {
  const { railNav } = await import('../public/v2/ui/shell/rail.js');
  const { NAV } = await import('../public/v2/core/routes.js');
  const html = railNav({});
  assert.ok(!html.includes('data-nav="series"'), 'default railNav hides series');
  const tabs = NAV.filter((n) => n.tab !== null);
  for (const n of tabs) assert.ok(html.includes(`data-nav="${n.key}"`), `${n.key} tab present`);
});

// ── 3. moreSheetNode accepts navItems override ────────────────────────────────────────────────────

test('moreSheetNode({ navItems }) with riso nav shows Series link', async () => {
  const { moreSheetNode } = await import('../public/v2/ui/shell/bottom-nav.js');
  const { makeNav } = await import('../public/v2/core/routes.js');
  const withSeries = makeNav(true);
  const { node } = moreSheetNode(doc, { navItems: withSeries });
  const links = Array.from(node.querySelectorAll('a'));
  assert.ok(links.some((a) => a.getAttribute('href') === '#/series'), 'Series link in more sheet');
});

test('moreSheetNode({}) without navItems: backward compat — no series', async () => {
  const { moreSheetNode } = await import('../public/v2/ui/shell/bottom-nav.js');
  const { node } = moreSheetNode(doc);
  const links = Array.from(node.querySelectorAll('a'));
  assert.ok(!links.some((a) => a.getAttribute('href') === '#/series'), 'no series by default');
});

// ── 4. Series route nav key becomes 'series' (not 'videos') when series is in NAV ──────────────

test('ROUTES includes a series row', async () => {
  const { ROUTES } = await import('../public/v2/core/routes.js');
  const row = ROUTES.find((r) => r.key === 'series');
  assert.ok(row, 'series route row exists');
  assert.equal(row.nav, 'series', 'series route nav key is "series"');
});

// ── 5. make/3d route exists ───────────────────────────────────────────────────────────────────────

test('ROUTES includes a make-3d row for #/make/3d', async () => {
  const { ROUTES } = await import('../public/v2/core/routes.js');
  const row = ROUTES.find((r) => r.key === 'make-3d');
  assert.ok(row, 'make-3d route row exists');
  assert.ok(row.kind === 'v2', 'make-3d is a v2 route');
});

test('resolveHash("#/make/3d") resolves to the make-3d route', async () => {
  const { resolveHash } = await import('../public/v2/core/routes.js');
  const result = resolveHash('#/make/3d');
  assert.equal(result.type, 'route');
  assert.equal(result.key, 'make-3d');
});

// ── 6. risoReels switch in SYSTEM_FIELDS ─────────────────────────────────────────────────────────

test('SYSTEM_FIELDS includes a riso section with risoReelsEnabled switch', async () => {
  const { SYSTEM_FIELDS } = await import('../public/v2/features/settings/system.model.js');
  assert.ok(SYSTEM_FIELDS.riso, 'SYSTEM_FIELDS.riso section exists');
  const field = SYSTEM_FIELDS.riso.find((s) => s.key === 'risoReelsEnabled');
  assert.ok(field, 'risoReelsEnabled field exists');
  assert.equal(field.type, 'switch');
  assert.equal(field.path, 'risoReels.enabled');
});

test('ALL_SYSTEM_FIELDS includes the risoReelsEnabled field', async () => {
  const { ALL_SYSTEM_FIELDS } = await import('../public/v2/features/settings/system.model.js');
  const field = ALL_SYSTEM_FIELDS.find((s) => s.key === 'risoReelsEnabled');
  assert.ok(field, 'risoReelsEnabled in ALL_SYSTEM_FIELDS');
});

test('risoReelsEnabled field has a label in en.settings.js', async () => {
  const { STRINGS } = await import('../public/v2/strings/en.js');
  const label = STRINGS.settingsA?.system?.fields?.risoReelsEnabled?.label;
  assert.ok(label, `risoReelsEnabled has a label: got ${String(label)}`);
});

// ── 7. Series disabled page has a link to settings ───────────────────────────────────────────────

test('series route: disabled state renders an element linking to the settings advanced tab', async () => {
  // Set up fake DOM
  const page = doc.createElement('div');
  const err = Object.assign(new Error('riso disabled'), { code: 'riso_disabled', status: 409 });
  const api = async () => { throw err; };

  const { render } = await import('../public/v2/features/series/series.route.js');
  await render(page, [], {}, { api, hostname: 'localhost' });

  // The disabled panel must include a link pointing at the settings advanced tab
  const disabledEl = page.querySelector('[data-riso-disabled]');
  assert.ok(disabledEl, 'disabled panel rendered');
  const html = disabledEl.innerHTML ?? '';
  // Should have a link to settings/advanced or a data-action to go there
  const hasLink = html.includes('#/settings') || html.includes('settings');
  assert.ok(hasLink, `disabled panel should link to settings. Got: ${html.slice(0, 300)}`);
});

// ── 8. Chooser module exports and structure ───────────────────────────────────────────────────────

test('new-video-chooser exports openNewVideoChooser and startChooserListener', async () => {
  const m = await import('../public/v2/ui/new-video-chooser.js');
  assert.ok(typeof m.openNewVideoChooser === 'function', 'openNewVideoChooser exported');
  assert.ok(typeof m.startChooserListener === 'function', 'startChooserListener exported');
});

test('Fix 1: make-3d render calls mountReelEngine(slot, null, stillShown) via deps injection', async () => {
  const { render } = await import('../public/v2/features/make-3d/make-3d.route.js');
  const { doc: d } = shellDocument();
  const pageEl = d.createElement('div');
  d.body.append(pageEl);

  let calledWith = null;
  const mockMount = (slot, item, stillShown) => { calledWith = { slot, item, stillShown }; return () => {}; };

  const ctrl = await render(pageEl, [], {}, { mountReelEngine: mockMount });

  assert.ok(calledWith, 'mountReelEngine was called');
  assert.equal(calledWith.item, null, 'item is null (no specific video)');
  assert.ok(typeof calledWith.stillShown === 'function', 'stillShown is a function');
  assert.ok(typeof ctrl?.destroy === 'function', 'render returns { destroy }');
});

test('Fix 1: make-3d stillShown returns true while slot is connected, false after destroy', async () => {
  const { render } = await import('../public/v2/features/make-3d/make-3d.route.js');
  const { doc: d } = shellDocument();
  const pageEl = d.createElement('div');
  d.body.append(pageEl);

  let capturedStillShown = null;
  const mockMount = (_s, _i, fn) => { capturedStillShown = fn; return () => {}; };

  const ctrl = await render(pageEl, [], {}, { mountReelEngine: mockMount });
  assert.ok(capturedStillShown(), 'stillShown true before destroy');
  ctrl.destroy();
  assert.ok(!capturedStillShown(), 'stillShown false after destroy');
});

test('Fix 1: make-3d destroy calls the cleanup returned by mountReelEngine', async () => {
  const { render } = await import('../public/v2/features/make-3d/make-3d.route.js');
  const { doc: d } = shellDocument();
  const pageEl = d.createElement('div');
  d.body.append(pageEl);

  let cleanupCalled = false;
  const mockMount = () => () => { cleanupCalled = true; };

  const ctrl = await render(pageEl, [], {}, { mountReelEngine: mockMount });
  ctrl.destroy();
  assert.ok(cleanupCalled, 'mountReelEngine cleanup called on destroy');
});

// ── 14. Fix 4: risoReels Zod schema + nav rebuild logic ──────────────────────────────────────────

test('Fix 4: risoReels.enabled field passes Zod schema validation', async () => {
  const { risoReelsSchema } = await import('../src/riso/config.js');
  assert.doesNotThrow(() => risoReelsSchema.parse({ enabled: true }), 'enabled:true parses');
  assert.doesNotThrow(() => risoReelsSchema.parse({ enabled: false }), 'enabled:false parses');
  assert.doesNotThrow(() => risoReelsSchema.parse({}), 'empty object uses default');
  const r = risoReelsSchema.parse({ enabled: true });
  assert.equal(r.enabled, true, 'enabled value survives parse');
});

test('Fix 4: makeNav(enabled) correctly adds/removes Series — no page reload needed', async () => {
  const { makeNav } = await import('../public/v2/core/routes.js');
  // Simulate app.js settings-changed handler: navState = makeNav(Boolean(settings.risoReels.enabled))
  let navState = makeNav(false);
  assert.ok(!navState.some((n) => n.key === 'series'), 'no series initially');

  navState = makeNav(Boolean({ enabled: true }.enabled));
  assert.ok(navState.some((n) => n.key === 'series'), 'series added after settings update');

  navState = makeNav(Boolean({ enabled: false }.enabled));
  assert.ok(!navState.some((n) => n.key === 'series'), 'series removed when disabled again');
});

test('review: a Settings save rebuilds the menu with its badges and the current-page mark', async () => {
  const fs = await import('node:fs');
  const src = fs.readFileSync(new URL('../public/v2/app.js', import.meta.url), 'utf8');
  assert.match(src, /addEventListener\('app:settings-changed', \(\) => loadSettings\(\)\.then\(refreshNav\)/);
  const body = src.slice(src.indexOf('function refreshNav()'), src.indexOf('function refreshNav()') + 300);
  assert.match(body, /rebuildNav\(\);\s*applyCounts\(document, lastCounts\);\s*markNav\(currentNav\);/);
  assert.match(src, /addEventListener\('app:counts', \(e\) => \{ lastCounts = e\.detail \?\? \{\}; \}\)/);
});

test('review: chooser.css uses only the app tokens (no invented --color-* names, no raw hex)', async () => {
  const fs = await import('node:fs');
  const css = fs.readFileSync(new URL('../public/v2/css/features/chooser.css', import.meta.url), 'utf8');
  assert.ok(!/var\(--color-/.test(css), 'no --color-* tokens (they do not exist)');
  assert.ok(!/#[0-9a-fA-F]{3,8}\b/.test(css), 'no raw hex colours');
  const tokens = fs.readFileSync(new URL('../public/v2/css/tokens.css', import.meta.url), 'utf8');
  for (const [, name] of css.matchAll(/var\((--pp-[a-z0-9-]+)/g)) assert.ok(tokens.includes(`${name}:`), `${name} is defined in tokens.css`);
});
