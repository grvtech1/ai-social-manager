// New video chooser: a dialog that opens when the user clicks "+ New video" (or presses N).
// Five choices:
//   1. From a topic or link  -> #/ideas
//   2. AI voice video        -> video picker, then #/videos/<id>/tools?tab=fullai
//   3. 3D reel               -> #/make/3d
//   4. Riso episode (Series) -> #/series  (or note linking to Settings when off)
//   5. Record yourself       -> #/videos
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

test('openNewVideoChooser opens a dialog with 5 choice buttons', async () => {
  const { openNewVideoChooser } = await import('../public/v2/ui/new-video-chooser.js');
  const { doc: d } = shellDocument();
  const btn = d.createElement('button');
  btn.setAttribute('tabindex', '0');
  d.body.append(btn);
  btn.focus();

  openNewVideoChooser({ doc: d, getRisoEnabled: () => false, getVideos: async () => [] });

  // A dialog must be open
  const dialog = d.querySelector('dialog');
  assert.ok(dialog?.open, 'dialog is open');

  // 5 items / options
  const items = Array.from(dialog.querySelectorAll('[data-chooser-target]'));
  assert.equal(items.length, 5, `expected 5 chooser items, got ${items.length}`);
});

test('chooser item targets: ideas, fullai-picker, make/3d, series, videos', async () => {
  const { openNewVideoChooser } = await import('../public/v2/ui/new-video-chooser.js');
  const { doc: d } = shellDocument();
  const btn = d.createElement('button');
  btn.setAttribute('tabindex', '0');
  d.body.append(btn);
  btn.focus();

  openNewVideoChooser({ doc: d, getRisoEnabled: () => false, getVideos: async () => [] });

  const dialog = d.querySelector('dialog');
  const items = Array.from(dialog.querySelectorAll('[data-chooser-target]'));
  const targets = items.map((i) => i.getAttribute('data-chooser-target'));
  assert.ok(targets.includes('ideas'), 'ideas target');
  assert.ok(targets.includes('fullai-picker'), 'fullai-picker target');
  assert.ok(targets.includes('make-3d'), 'make-3d target');
  assert.ok(targets.includes('series'), 'series target');
  assert.ok(targets.includes('record'), 'record target');
});

test('chooser: picking "From a topic or link" navigates to #/ideas', async () => {
  const { openNewVideoChooser } = await import('../public/v2/ui/new-video-chooser.js');
  const { doc: d } = shellDocument();
  const btn = d.createElement('button');
  btn.setAttribute('tabindex', '0');
  d.body.append(btn);
  btn.focus();

  let navigated = null;
  openNewVideoChooser({ doc: d, getRisoEnabled: () => false, getVideos: async () => [], onNavigate: (hash) => { navigated = hash; } });

  const dialog = d.querySelector('dialog');
  const ideasItem = Array.from(dialog.querySelectorAll('[data-chooser-target]')).find((i) => i.getAttribute('data-chooser-target') === 'ideas');
  assert.ok(ideasItem, 'ideas item found');
  ideasItem.click();

  assert.equal(navigated, '#/ideas', 'navigates to #/ideas');
  // dialog should close
  assert.ok(!dialog.open, 'dialog closed after pick');
});

test('chooser: picking "3D reel" navigates to #/make/3d', async () => {
  const { openNewVideoChooser } = await import('../public/v2/ui/new-video-chooser.js');
  const { doc: d } = shellDocument();
  const btn = d.createElement('button');
  btn.setAttribute('tabindex', '0');
  d.body.append(btn);
  btn.focus();

  let navigated = null;
  openNewVideoChooser({ doc: d, getRisoEnabled: () => false, getVideos: async () => [], onNavigate: (hash) => { navigated = hash; } });

  const dialog = d.querySelector('dialog');
  const item3d = Array.from(dialog.querySelectorAll('[data-chooser-target]')).find((i) => i.getAttribute('data-chooser-target') === 'make-3d');
  assert.ok(item3d, '3d item found');
  item3d.click();

  assert.equal(navigated, '#/make/3d', 'navigates to #/make/3d');
});

test('chooser: picking "Record yourself" navigates to #/videos', async () => {
  const { openNewVideoChooser } = await import('../public/v2/ui/new-video-chooser.js');
  const { doc: d } = shellDocument();
  const btn = d.createElement('button');
  btn.setAttribute('tabindex', '0');
  d.body.append(btn);
  btn.focus();

  let navigated = null;
  openNewVideoChooser({ doc: d, getRisoEnabled: () => false, getVideos: async () => [], onNavigate: (hash) => { navigated = hash; } });

  const dialog = d.querySelector('dialog');
  const recordItem = Array.from(dialog.querySelectorAll('[data-chooser-target]')).find((i) => i.getAttribute('data-chooser-target') === 'record');
  assert.ok(recordItem, 'record item found');
  recordItem.click();

  assert.equal(navigated, '#/videos', 'navigates to #/videos');
});

test('chooser: Escape closes the dialog and returns focus', async () => {
  const { openNewVideoChooser } = await import('../public/v2/ui/new-video-chooser.js');
  const { doc: d, view: v } = shellDocument();
  const btn = d.createElement('button');
  btn.setAttribute('tabindex', '0');
  v.append(btn);
  btn.focus();

  openNewVideoChooser({ doc: d, getRisoEnabled: () => false, getVideos: async () => [] });

  const dialog = d.querySelector('dialog');
  assert.ok(dialog?.open, 'dialog open');
  press(d, 'Escape');
  assert.ok(!dialog.open, 'dialog closed on Escape');
  assert.equal(d.activeElement, btn, 'focus returned to opener');
});

// ── 9. startChooserListener: pp:new-video cancels fallback and opens chooser ─────────────────────

test('startChooserListener: pp:new-video event is cancelled and chooser opens', async () => {
  const { startChooserListener } = await import('../public/v2/ui/new-video-chooser.js');
  const { doc: d } = shellDocument();
  const fakeWin = Object.assign(d.defaultView, { location: { hash: '#/today' } });

  let chooserOpened = false;
  const stop = startChooserListener({
    win: fakeWin, doc: d,
    getRisoEnabled: () => false,
    getVideos: async () => [],
    openChooser: () => { chooserOpened = true; },
  });

  const ev = new FakeEvent('pp:new-video', { cancelable: true });
  const notCancelled = fakeWin.dispatchEvent(ev);
  assert.equal(notCancelled, false, 'event was cancelled (preventDefault called)');
  assert.ok(chooserOpened, 'chooser was opened');
  stop();
});

// ── 10. chooser: Series item shows riso-off note when risoReels is disabled ──────────────────────

test('chooser with risoReels off: series item shows an off note with settings link', async () => {
  const { openNewVideoChooser } = await import('../public/v2/ui/new-video-chooser.js');
  const { doc: d } = shellDocument();
  const btn = d.createElement('button');
  btn.setAttribute('tabindex', '0');
  d.body.append(btn);
  btn.focus();

  openNewVideoChooser({ doc: d, getRisoEnabled: () => false, getVideos: async () => [] });
  const dialog = d.querySelector('dialog');

  // The series option should mention it's off or link to settings
  const seriesItem = Array.from(dialog.querySelectorAll('[data-chooser-target]')).find((i) => i.getAttribute('data-chooser-target') === 'series');
  assert.ok(seriesItem, 'series item present even when off');
  // it should be visually disabled OR have a note text
  const isDisabled = seriesItem.disabled || seriesItem.getAttribute('aria-disabled') === 'true'
    || (seriesItem.textContent ?? '').toLowerCase().includes('off')
    || seriesItem.getAttribute('data-riso-off') !== null;
  assert.ok(isDisabled, 'series item is disabled or shows off state');
});

test('chooser with risoReels on: series item goes to #/series normally', async () => {
  const { openNewVideoChooser } = await import('../public/v2/ui/new-video-chooser.js');
  const { doc: d } = shellDocument();
  const btn = d.createElement('button');
  btn.setAttribute('tabindex', '0');
  d.body.append(btn);
  btn.focus();

  let navigated = null;
  openNewVideoChooser({ doc: d, getRisoEnabled: () => true, getVideos: async () => [], onNavigate: (h) => { navigated = h; } });
  const dialog = d.querySelector('dialog');

  const seriesItem = Array.from(dialog.querySelectorAll('[data-chooser-target]')).find((i) => i.getAttribute('data-chooser-target') === 'series');
  assert.ok(seriesItem, 'series item present');
  assert.ok(!seriesItem.disabled, 'series item not disabled when riso on');
  seriesItem.click();
  assert.equal(navigated, '#/series', 'navigates to #/series');
});
