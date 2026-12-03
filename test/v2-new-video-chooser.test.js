// New video chooser: a dialog that opens when the user clicks "+ New video" (or presses N).
// Five choices:
//   1. From a topic or link  -> #/ideas
//   2. AI voice video        -> video picker, then #/videos/<id>/tools?tab=fullai
//   3. 3D reel               -> #/make/3d
//   4. Riso episode (Series) -> #/series  (or note linking to Settings when off)
//   5. Record yourself       -> video picker sub-step -> #/record/<id>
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

test('chooser: picking "Record yourself" opens a sub-step (not immediate navigation)', async () => {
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

  assert.equal(navigated, null, 'no immediate navigation — sub-step opens');
  const backBtn = dialog.querySelector('[data-back]');
  assert.ok(backBtn, 'sub-step Back button present');
  assert.ok(dialog.open, 'dialog still open');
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

// ── 11. Fix 2: AI voice + Record sub-step picker ─────────────────────────────────────────────────

test('Fix 2: clicking "AI voice video" opens sub-step and does not navigate immediately', async () => {
  const { openNewVideoChooser } = await import('../public/v2/ui/new-video-chooser.js');
  const { doc: d } = shellDocument();
  d.body.append(d.createElement('button'));

  let navigated = null;
  openNewVideoChooser({ doc: d, getRisoEnabled: () => false, getVideos: async () => [], onNavigate: (h) => { navigated = h; } });
  const dialog = d.querySelector('dialog');
  const fullaiItem = Array.from(dialog.querySelectorAll('[data-chooser-target]')).find((i) => i.getAttribute('data-chooser-target') === 'fullai-picker');
  assert.ok(fullaiItem, 'fullai-picker item found');
  fullaiItem.click();

  assert.equal(navigated, null, 'no immediate navigation');
  assert.ok(dialog.querySelector('[data-back]'), 'sub-step Back button present');
  assert.ok(dialog.open, 'dialog still open');
});

test('Fix 2: sub-step Back button returns to main list (5 items)', async () => {
  const { openNewVideoChooser } = await import('../public/v2/ui/new-video-chooser.js');
  const { doc: d } = shellDocument();
  d.body.append(d.createElement('button'));

  openNewVideoChooser({ doc: d, getRisoEnabled: () => false, getVideos: async () => [], onNavigate: () => {} });
  const dialog = d.querySelector('dialog');
  const recordItem = Array.from(dialog.querySelectorAll('[data-chooser-target]')).find((i) => i.getAttribute('data-chooser-target') === 'record');
  recordItem.click();
  assert.ok(dialog.querySelector('[data-back]'), 'sub-step shown');

  dialog.querySelector('[data-back]').click();
  assert.equal(dialog.querySelectorAll('[data-chooser-target]').length, 5, 'main list restored with 5 items');
});

test('Fix 2: sub-step video links use #/videos/<id>/tools?tab=fullai for fullai', async () => {
  const { openNewVideoChooser } = await import('../public/v2/ui/new-video-chooser.js');
  const { doc: d } = shellDocument();
  d.body.append(d.createElement('button'));

  const fakeVideos = [{ id: 'vid1', title: 'Draft 1' }, { id: 'vid2', title: 'Draft 2' }];
  let resolveVids;
  const vidPromise = new Promise((r) => { resolveVids = r; });

  openNewVideoChooser({ doc: d, getRisoEnabled: () => false, getVideos: () => vidPromise, onNavigate: () => {} });
  const dialog = d.querySelector('dialog');
  dialog.querySelector('[data-chooser-target="fullai-picker"]').click();

  resolveVids(fakeVideos);
  await vidPromise;
  await new Promise((r) => setTimeout(r, 0));

  const links = Array.from(dialog.querySelectorAll('.chooser-video-link'));
  assert.ok(links.length >= 1, `at least 1 link shown, got ${links.length}`);
  const href = links[0]?.getAttribute('href') ?? '';
  assert.ok(href.includes('/tools?tab=fullai'), `fullai link correct: ${href}`);
  assert.ok(href.includes('vid1'), `link contains id: ${href}`);
});

test('Fix 2: sub-step video links use #/record/<id> for record', async () => {
  const { openNewVideoChooser } = await import('../public/v2/ui/new-video-chooser.js');
  const { doc: d } = shellDocument();
  d.body.append(d.createElement('button'));

  const fakeVideos = [{ id: 'vid3', title: 'Draft 3' }];
  let resolveVids;
  const vidPromise = new Promise((r) => { resolveVids = r; });

  openNewVideoChooser({ doc: d, getRisoEnabled: () => false, getVideos: () => vidPromise, onNavigate: () => {} });
  const dialog = d.querySelector('dialog');
  dialog.querySelector('[data-chooser-target="record"]').click();

  resolveVids(fakeVideos);
  await vidPromise;
  await new Promise((r) => setTimeout(r, 0));

  const links = Array.from(dialog.querySelectorAll('.chooser-video-link'));
  assert.ok(links.length >= 1, `at least 1 record link shown, got ${links.length}`);
  const href = links[0]?.getAttribute('href') ?? '';
  assert.ok(href.startsWith('#/record/'), `record link format: ${href}`);
  assert.ok(href.includes('vid3'), `link contains id: ${href}`);
});

test('Fix 2: sub-step shows empty state when getVideos returns no videos', async () => {
  const { openNewVideoChooser } = await import('../public/v2/ui/new-video-chooser.js');
  const { doc: d } = shellDocument();
  d.body.append(d.createElement('button'));

  openNewVideoChooser({ doc: d, getRisoEnabled: () => false, getVideos: async () => [], onNavigate: () => {} });
  const dialog = d.querySelector('dialog');
  dialog.querySelector('[data-chooser-target="record"]').click();
  await new Promise((r) => setTimeout(r, 0));

  const status = dialog.querySelector('.chooser-status');
  assert.ok(status, 'status element present');
  assert.ok((status.textContent ?? '').length > 0, 'empty state text non-empty');
});

test('Fix 2: sub-step shows error state when getVideos rejects', async () => {
  const { openNewVideoChooser } = await import('../public/v2/ui/new-video-chooser.js');
  const { doc: d } = shellDocument();
  d.body.append(d.createElement('button'));

  openNewVideoChooser({ doc: d, getRisoEnabled: () => false, getVideos: async () => { throw new Error('net'); }, onNavigate: () => {} });
  const dialog = d.querySelector('dialog');
  dialog.querySelector('[data-chooser-target="fullai-picker"]').click();
  await new Promise((r) => setTimeout(r, 0));

  const errEl = dialog.querySelector('.chooser-status--error');
  assert.ok(errEl, 'error status element present');
});

// ── 12. Fix 3: Series off → navigates to settings ────────────────────────────────────────────────

test('Fix 3: series option (riso off) click navigates to settings advanced tab', async () => {
  const { openNewVideoChooser } = await import('../public/v2/ui/new-video-chooser.js');
  const { doc: d } = shellDocument();
  d.body.append(d.createElement('button'));

  let navigated = null;
  openNewVideoChooser({ doc: d, getRisoEnabled: () => false, getVideos: async () => [], onNavigate: (h) => { navigated = h; } });
  const dialog = d.querySelector('dialog');
  const seriesItem = Array.from(dialog.querySelectorAll('[data-chooser-target]')).find((i) => i.getAttribute('data-chooser-target') === 'series');
  assert.ok(seriesItem, 'series item present');
  seriesItem.click();

  assert.ok(navigated != null, 'series-off does navigate (not silently ignored)');
  assert.ok(navigated?.includes('#/settings'), `navigates to settings, got: ${navigated}`);
  assert.ok(navigated?.includes('advanced'), `navigates to advanced tab, got: ${navigated}`);
});

// ── 13. Fix 1: make-3d.route.js calls mountReelEngine ────────────────────────────────────────────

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

// 3 Dec review: the app passed `getVideos: async () => []`, so in the real app the pick step always said "no drafts"
// (the fake-API tests could not see it), and ids went into the links unencoded.
test('review: sub-step links encode the video id', async () => {
  const { openNewVideoChooser } = await import('../public/v2/ui/new-video-chooser.js');
  const { doc: d } = shellDocument();
  d.body.append(d.createElement('button'));
  const vids = Promise.resolve([{ id: 'a b/c?d', title: 'Odd id' }]);
  openNewVideoChooser({ doc: d, getRisoEnabled: () => false, getVideos: () => vids, onNavigate: () => {} });
  const dialog = d.querySelector('dialog');
  dialog.querySelector('[data-chooser-target="record"]').click();
  await vids;
  await new Promise((r) => setTimeout(r, 0));
  const href = dialog.querySelector('.chooser-video-link')?.getAttribute('href');
  assert.equal(href, '#/record/a%20b%2Fc%3Fd');
});

test('review: the app gives the chooser the real video list (never an empty stub)', async () => {
  const fs = await import('node:fs');
  const src = fs.readFileSync(new URL('../public/v2/app.js', import.meta.url), 'utf8');
  const block = src.slice(src.indexOf('startChooserListener({'), src.indexOf('startChooserListener({') + 900);
  assert.ok(!/getVideos:\s*async\s*\(\)\s*=>\s*\[\]/.test(block), 'getVideos must not be an empty stub');
  assert.match(block, /loadVideos\(\)/, 'getVideos reads the shared video snapshot');
  assert.match(block, /recentVideos\(/, 'newest first, ideas left out (the Videos page rule)');
});

// 3 Dec code review: an empty or failed pick step had no way on; a load answering after Back touched a detached step;
// the Record step said "AI-voice video"; a Settings save rebuilt the menu without its badges and current-page mark.
const tick = () => new Promise((r) => setTimeout(r, 0));
function openStep(target, getVideos) {
  return import('../public/v2/ui/new-video-chooser.js').then(({ openNewVideoChooser }) => {
    const { doc: d } = shellDocument();
    d.body.append(d.createElement('button'));
    const went = [];
    openNewVideoChooser({ doc: d, getRisoEnabled: () => false, getVideos, onNavigate: (h) => went.push(h) });
    const dialog = d.querySelector('dialog');
    dialog.querySelector(`[data-chooser-target="${target}"]`).click();
    return { dialog, went };
  });
}

test('review: an empty pick step offers "Start from a topic or link" (-> #/ideas)', async () => {
  const { dialog, went } = await openStep('fullai-picker', async () => []);
  await tick(); await tick();
  const go = dialog.querySelector('[data-go-ideas]');
  assert.ok(go, 'the empty step has an action');
  go.click();
  assert.deepEqual(went, ['#/ideas']);
});

test('review: a failed load offers Try again, which loads again', async () => {
  let calls = 0;
  const { dialog } = await openStep('record', async () => { calls += 1; if (calls === 1) throw new Error('down'); return [{ id: 'v1', title: 'One' }]; });
  await tick(); await tick();
  const retry = dialog.querySelector('[data-retry]');
  assert.ok(retry, 'the failed step has Try again');
  retry.click();
  await tick(); await tick();
  assert.equal(calls, 2);
  assert.equal(dialog.querySelector('.chooser-video-link')?.getAttribute('href'), '#/record/v1');
});

test('review: a load that answers after Back does not fill the closed step', async () => {
  let release;
  const slow = new Promise((r) => { release = r; });
  const { dialog } = await openStep('fullai-picker', () => slow);
  dialog.querySelector('[data-back]').click();
  release([{ id: 'late', title: 'Late' }]);
  await slow; await tick(); await tick();
  assert.equal(dialog.querySelector('.chooser-video-link'), null, 'no late links anywhere in the dialog');
  assert.equal(dialog.querySelectorAll('[data-chooser-target]').length, 5, 'the five options are back');
});

test('review: the Record step says it is for recording, the AI voice step says AI voice', async () => {
  const rec = await openStep('record', async () => []);
  assert.match(rec.dialog.querySelector('.chooser-substep-hint').textContent, /record/i);
  const ai = await openStep('fullai-picker', async () => []);
  assert.match(ai.dialog.querySelector('.chooser-substep-hint').textContent, /AI-voice/);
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
