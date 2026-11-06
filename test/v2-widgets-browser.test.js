// R4-V2 P3-B2 browser test (integration worktree only; the merge captain runs it): the widgets in a REAL browser with the real stylesheet.
// Keys and the mouse go through Chrome's input pipeline (test/v2-widgets-harness.mjs), so the native <dialog>, Tab, Esc and the range
// input are the real ones. Covers: dialog (focus in by X10, Esc, backdrop, focus back to the opener, Tab and Shift+Tab WRAP inside, the
// page behind is inert), confirmDialog (defaults to Cancel), the sheet on a phone, tabs (arrows, Home/End, ?tab= without a route change),
// menu (arrows, Esc, Tab, outside click), toasts (text in the polite region, exactly two live regions, 8 s timer, Undo), reduced motion
// (no running animation), 44 px targets. Written without being able to run a browser: the captain's first run may need small fixes.
// Run (PowerShell, from the integration worktree): node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/v2-widgets-browser.test.js
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { bootWidgets, widgetsSkip as skip } from './v2-widgets-harness.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let booting = null;
const page = () => (booting ??= bootWidgets());
test.after(async () => { if (booting) await (await booting).close(); });

const DRAWN = 'document.getElementById("view") && !document.getElementById("view").hasAttribute("aria-busy") && document.getElementById("view").children.length > 0';
const NO_DIALOG = '!document.querySelector("dialog.pp-dialog")';

// ---- functions that run IN THE PAGE (they are sent as source: no outside variables) ----
const fixture = () => {
  document.getElementById('t-fixture')?.remove();
  const f = document.createElement('div');
  f.id = 't-fixture';
  f.innerHTML = '<button id="t-before" type="button">Before</button> <button id="t-open" type="button">Open</button> <button id="t-after" type="button">After</button>';
  document.getElementById('view').append(f);
  document.getElementById('t-open').focus();
  return document.activeElement.id;
};
const openDialogIn = async (opts) => {
  const { openDialog } = await import('/v2/ui/pp-dialog.js');
  window.__d = openDialog({
    title: 'Test dialog',
    closeLabel: 'Close',
    content: (body) => { for (const t of ['One', 'Two']) { const b = document.createElement('button'); b.type = 'button'; b.textContent = t; body.append(b); } },
    ...(opts ?? {}),
  });
  return true;
};
const where = () => {
  const a = document.activeElement;
  const d = document.querySelector('dialog.pp-dialog[open]');
  return { inside: Boolean(d) && d.contains(a), id: a.id, tag: a.tagName.toLowerCase(), text: (a.getAttribute('aria-label') || a.textContent || '').trim().slice(0, 24) };
};
const ask = async (opts) => {
  const { confirmDialog } = await import('/v2/ui/confirm-dialog.js');
  window.__answer = 'pending';
  confirmDialog({ title: 'Delete this video?', body: 'This cannot be undone.', confirmLabel: 'Delete video', cancelLabel: 'Cancel', ...(opts ?? {}) }).then((v) => { window.__answer = v; });
  return true;
};
const rectOf = (selector) => {
  const e = document.querySelector(selector);
  if (!e) return null;
  e.scrollIntoView({ block: 'center', inline: 'center' }); // a real mouse click only lands on what is inside the window
  const r = e.getBoundingClientRect();
  return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2), w: Math.round(r.width), h: Math.round(r.height), bottom: Math.round(r.bottom), top: Math.round(r.top) };
};
const mountTabs = async () => {
  const { createTabs } = await import('/v2/ui/pp-tabs.js');
  window.__hc = 0;
  window.addEventListener('hashchange', () => { window.__hc += 1; });
  history.replaceState(null, '', '#/today?tab=checks');
  const t = createTabs({ label: 'Sections', tabs: [{ id: 'details', label: 'Details', panel: 'Details body' }, { id: 'checks', label: 'Checks', panel: 'Checks body' }, { id: 'schedule', label: 'Schedule', panel: 'Schedule body' }] });
  document.getElementById('t-fixture').append(t.el);
  document.querySelector('[role="tab"][aria-selected="true"]').focus();
  return t.selectedId();
};
const tabsState = () => ({
  selected: document.querySelector('[role="tab"][aria-selected="true"]').dataset.tab,
  focus: document.activeElement.dataset.tab ?? document.activeElement.getAttribute('role'),
  shown: [...document.querySelectorAll('[role="tabpanel"]')].filter((p) => !p.hidden).map((p) => p.textContent),
  tabindex: [...document.querySelectorAll('[role="tab"]')].map((t) => t.getAttribute('tabindex')),
  hash: location.hash,
  hashchanges: window.__hc,
  fixtureKept: Boolean(document.getElementById('t-fixture')),
});
const mountMenu = async () => {
  const { createMenu } = await import('/v2/ui/pp-menu.js');
  window.__picked = [];
  window.__m = createMenu({ label: 'More actions', trigger: '…', items: [{ id: 'rename', label: 'Rename' }, { id: 'copy', label: 'Copy link' }, { id: 'delete', label: 'Delete video', danger: true }], onSelect: (id) => window.__picked.push(id) });
  document.getElementById('t-fixture').append(window.__m.el);
  window.__m.button.focus();
  return true;
};
const menuState = () => ({
  expanded: window.__m.button.getAttribute('aria-expanded'),
  listHidden: window.__m.listEl.hidden,
  active: document.activeElement === window.__m.button ? 'button' : (document.activeElement.textContent || '').trim(),
  picked: window.__picked.join(','),
});
const showToast = async (opts) => {
  const { createToastRegion } = await import('/v2/ui/pp-toast-region.js');
  window.__region = createToastRegion({ duration: opts.duration }); // a new region each time, so each call has its own duration
  window.__undone = false;
  window.__region.toast(opts.message, opts.undo ? { announce: `${opts.message}. Undo is available`, undo: { label: 'Undo', onUndo: () => { window.__undone = true; } } } : {});
  return true;
};
const openLongDialog = async () => {
  const { openDialog } = await import('/v2/ui/pp-dialog.js');
  window.__d = openDialog({
    title: 'Long text',
    closeLabel: 'Close',
    content: (body) => { for (let i = 1; i <= 60; i += 1) { const para = document.createElement('p'); para.textContent = `Paragraph ${i}. This is long enough to make the body scroll.`; body.append(para); } },
  });
  return true;
};
const mountManyTabs = async () => {
  const { createTabs } = await import('/v2/ui/pp-tabs.js');
  history.replaceState(null, '', '#/today');
  const tabs = Array.from({ length: 12 }, (_, i) => ({ id: `t${i}`, label: `Section number ${i + 1}`, panel: `Panel ${i + 1}` }));
  const t = createTabs({ label: 'Many sections', tabs });
  document.getElementById('t-fixture').append(t.el);
  t.el.querySelector('[role="tab"][aria-selected="true"]').focus();
  return true;
};
const liveRegions = () => [...document.querySelectorAll('[aria-live], [role="status"], [role="alert"], [role="log"]')].map((e) => e.id || e.className);
const dialogAnimations = async () => {
  const { openDialog } = await import('/v2/ui/pp-dialog.js');
  const { createToastRegion } = await import('/v2/ui/pp-toast-region.js');
  openDialog({ title: 'Motion', content: 'x', closeLabel: 'Close' });
  createToastRegion({ duration: 60_000 }).toast('Saved');
  return document.getAnimations().length; // getAnimations() makes the browser compute styles first, so the entrance animations are counted
};

// ---------------------------------------------------------------- the wiring
test('v2.css imports widgets.css into the components layer (the captain\'s line)', { skip }, () => {
  const css = fs.readFileSync(path.join(root, 'public/v2/css/v2.css'), 'utf8');
  assert.match(css, /@import url\('\.\/components\/widgets\.css'\) layer\(components\);/);
});

// ---------------------------------------------------------------- dialog
test('dialog: focus goes in (the title, X10), Esc closes it, focus is back on the opener', { skip, timeout: 120_000 }, async () => {
  const p = await page();
  await p.open('#/today');
  await p.wait(DRAWN);
  assert.equal(await p.run(fixture), 't-open');
  await p.run(openDialogIn);
  const w = await p.run(where);
  assert.deepEqual([w.inside, w.tag], [true, 'h2'], 'focus starts on the title');
  await p.press('Escape');
  await p.wait(NO_DIALOG);
  assert.equal((await p.run(where)).id, 't-open', 'back on the opener');
});

test('dialog: Tab and Shift+Tab wrap inside; the page behind is never reached and cannot be focused from script (F2 review item 5)', { skip, timeout: 180_000 }, async () => {
  const p = await page();
  await p.open('#/today');
  await p.wait(DRAWN);
  await p.run(fixture);
  await p.run(openDialogIn);
  const forward = [];
  for (let i = 0; i < 4; i += 1) { await p.press('Tab'); forward.push((await p.run(where)).text); }
  assert.deepEqual(forward, ['Close', 'One', 'Two', 'Close'], 'from the last control Tab wraps to the first');
  await p.press('Tab', { shift: true });
  assert.equal((await p.run(where)).text, 'Two', 'Shift+Tab from the first control wraps to the last');
  for (let i = 0; i < 12; i += 1) {
    await p.press('Tab');
    const w = await p.run(where);
    assert.equal(w.inside, true, `Tab ${i + 1} stayed inside (${w.id || w.text})`);
  }
  for (let i = 0; i < 12; i += 1) {
    await p.press('Tab', { shift: true });
    const w = await p.run(where);
    assert.equal(w.inside, true, `Shift+Tab ${i + 1} stayed inside (${w.id || w.text})`);
  }
  const forced = await p.run(() => { document.getElementById('t-after').focus(); return document.activeElement.id; });
  assert.notEqual(forced, 't-after', 'the page behind is inert: script cannot focus it either');
  await p.press('Escape');
  await p.wait(NO_DIALOG);
});

test('dialog: a click on the backdrop closes a normal dialog, not a click inside; a destructive one ignores the backdrop', { skip, timeout: 120_000 }, async () => {
  const p = await page();
  await p.open('#/today');
  await p.wait(DRAWN);
  await p.run(fixture);
  await p.run(openDialogIn);
  const title = await p.run(rectOf, '.pp-dialog__title');
  await p.click(title.x, title.y);
  await p.sleep(250);
  assert.equal(await p.evalJs('Boolean(document.querySelector("dialog.pp-dialog[open]"))'), true, 'a click inside keeps it open');
  await p.click(5, 5);
  await p.wait(NO_DIALOG);
  assert.equal((await p.run(where)).id, 't-open');
  await p.run(openDialogIn, { danger: true });
  await p.click(5, 5);
  await p.sleep(250);
  assert.equal(await p.evalJs('Boolean(document.querySelector("dialog.pp-dialog[open]"))'), true, 'a destructive dialog ignores the backdrop');
  await p.press('Escape');
  await p.wait(NO_DIALOG);
});

test('confirmDialog: Cancel has focus, Enter answers false; the confirm button answers true; Esc answers false', { skip, timeout: 120_000 }, async () => {
  const p = await page();
  await p.open('#/today');
  await p.wait(DRAWN);
  await p.run(fixture);
  await p.run(ask, { danger: true });
  assert.equal((await p.run(where)).text, 'Cancel', 'a confirm defaults to Cancel');
  await p.press('Enter');
  await p.wait('window.__answer === false');
  await p.wait(NO_DIALOG);
  assert.equal((await p.run(where)).id, 't-open');
  await p.run(ask, { danger: true });
  await p.press('Tab');
  assert.equal((await p.run(where)).text, 'Delete video');
  await p.press('Enter');
  await p.wait('window.__answer === true');
  await p.run(ask);
  await p.press('Escape');
  await p.wait('window.__answer === false');
});

test('sheet: on a phone it sits on the bottom edge with a grabber; on a laptop it is a normal dialog', { skip, timeout: 120_000 }, async () => {
  const p = await page();
  await p.open('#/today', { width: 390 });
  await p.wait(DRAWN);
  await p.run(fixture);
  await p.run(openDialogIn, { sheet: true });
  await p.sleep(400); // the entrance animation
  const phone = await p.evalJs(`(() => { const r = document.querySelector('.pp-dialog__panel').getBoundingClientRect(); return { bottom: Math.round(r.bottom), vh: innerHeight, width: Math.round(r.width), vw: innerWidth, grabber: getComputedStyle(document.querySelector('.pp-dialog__grabber')).display }; })()`);
  assert.equal(phone.bottom, phone.vh, 'on the bottom edge');
  assert.equal(phone.width, phone.vw, 'full width');
  assert.equal(phone.grabber, 'block');
  await p.press('Escape');
  await p.wait(NO_DIALOG);
  await p.open('#/today', { width: 1440 });
  await p.wait(DRAWN);
  await p.run(fixture);
  await p.run(openDialogIn, { sheet: true });
  await p.sleep(400);
  const wide = await p.evalJs(`(() => { const r = document.querySelector('.pp-dialog__panel').getBoundingClientRect(); return { width: Math.round(r.width), vw: innerWidth, grabber: getComputedStyle(document.querySelector('.pp-dialog__grabber')).display }; })()`);
  assert.ok(wide.width < wide.vw / 2, 'a centred dialog, not a full-width sheet');
  assert.equal(wide.grabber, 'none');
});

test('targets: close button, dialog buttons, menu items, tabs, Undo are at least 44 px at 390 px', { skip, timeout: 120_000 }, async () => {
  const p = await page();
  await p.open('#/today', { width: 390 });
  await p.wait(DRAWN);
  await p.run(fixture);
  await p.run(mountTabs);
  await p.run(mountMenu);
  const measure = (selector) => p.evalJs(`(() => { const all = [...document.querySelectorAll(${JSON.stringify(selector)})].map((e) => { const r = e.getBoundingClientRect(); return { cls: e.className, w: Math.round(r.width), h: Math.round(r.height) }; }); return { count: all.length, small: all.filter((r) => r.w < 44 || r.h < 44) }; })()`);
  // The menu list is measured while it is OPEN (a closed list is display:none: 0 x 0) and before a dialog opens (focus moving into a dialog closes the menu).
  await p.run(() => { window.__m.open(); return true; });
  const open = await measure('.pp-menu__item, .pp-menu__btn, .pp-tabs__tab');
  assert.equal(open.count, 7, '3 menu items + the menu button + 3 tabs');
  assert.deepEqual(open.small, []);
  await p.run(() => { window.__m.close(); return true; });
  await p.run(showToast, { message: 'Moved', duration: 60_000, undo: true });
  await p.run(ask);
  await p.sleep(400);
  const rest = await measure('.pp-dialog__btn, .pp-dialog__x, .pp-toast__undo');
  assert.equal(rest.count, 3, 'Cancel + Delete video + the toast Undo; the confirm dialog has no X');
  assert.deepEqual(rest.small, []);
});

// ---------------------------------------------------------------- tabs
test('tabs: arrows, Home and End move focus and selection; ?tab= is read and written without a route change', { skip, timeout: 120_000 }, async () => {
  const p = await page();
  await p.open('#/today');
  await p.wait(DRAWN);
  await p.run(fixture);
  assert.equal(await p.run(mountTabs), 'checks', '?tab=checks in the address selects it');
  assert.deepEqual((await p.run(tabsState)).tabindex, ['-1', '0', '-1'], 'roving tabindex');
  await p.press('ArrowRight');
  assert.equal((await p.run(tabsState)).selected, 'schedule');
  await p.press('ArrowRight');
  assert.equal((await p.run(tabsState)).selected, 'details', 'wraps');
  await p.press('End');
  assert.equal((await p.run(tabsState)).selected, 'schedule');
  await p.press('Home');
  const s = await p.run(tabsState);
  assert.deepEqual([s.selected, s.focus, s.shown], ['details', 'details', ['Details body']]);
  assert.equal(s.hash, '#/today?tab=details', 'the address follows');
  assert.equal(s.hashchanges, 0, 'no route change');
  assert.equal(s.fixtureKept, true, 'the page was not redrawn');
  await p.press('Tab');
  assert.equal(await p.evalJs('document.activeElement.getAttribute("role")'), 'tabpanel', 'Tab from the tab goes to its panel');
});

// ---------------------------------------------------------------- menu
test('menu: arrows, Home/End, Esc, Enter, Tab and an outside click', { skip, timeout: 120_000 }, async () => {
  const p = await page();
  await p.open('#/today');
  await p.wait(DRAWN);
  await p.run(fixture);
  await p.run(mountMenu);
  await p.press('ArrowDown');
  let m = await p.run(menuState);
  assert.deepEqual([m.expanded, m.listHidden, m.active], ['true', false, 'Rename']);
  await p.press('ArrowDown');
  assert.equal((await p.run(menuState)).active, 'Copy link');
  await p.press('End');
  assert.equal((await p.run(menuState)).active, 'Delete video');
  await p.press('ArrowDown');
  assert.equal((await p.run(menuState)).active, 'Rename', 'wraps');
  await p.press('Escape');
  m = await p.run(menuState);
  assert.deepEqual([m.expanded, m.listHidden, m.active], ['false', true, 'button'], 'Esc closes and focus is back on the button');
  await p.press('Enter');
  await p.press('Enter');
  m = await p.run(menuState);
  assert.deepEqual([m.picked, m.expanded, m.active], ['rename', 'false', 'button']);
  await p.press('ArrowUp');
  assert.equal((await p.run(menuState)).active, 'Delete video', 'ArrowUp on the button opens at the last item');
  await p.press('Tab');
  m = await p.run(menuState);
  assert.equal(m.expanded, 'false', 'Tab closes it');
  assert.notEqual(m.active, 'Delete video');
  await p.run(() => { window.__m.open(); return true; });
  await p.click(5, 5);
  assert.equal((await p.run(menuState)).expanded, 'false', 'a press outside closes it');
});

test('menu inside a dialog: Esc closes the menu first and the dialog on the next Esc', { skip, timeout: 120_000 }, async () => {
  const p = await page();
  await p.open('#/today');
  await p.wait(DRAWN);
  await p.run(fixture);
  await p.run(async () => {
    const { createMenu } = await import('/v2/ui/pp-menu.js');
    const { openDialog } = await import('/v2/ui/pp-dialog.js');
    window.__m = createMenu({ label: 'More actions', trigger: '…', items: [{ id: 'a', label: 'Rename' }, { id: 'b', label: 'Copy link' }], onSelect() {} });
    window.__picked = [];
    openDialog({ title: 'Versions', closeLabel: 'Close', content: window.__m.el });
    window.__m.button.focus();
    window.__m.open();
    return true;
  });
  await p.press('Escape');
  assert.equal((await p.run(menuState)).expanded, 'false');
  assert.equal(await p.evalJs('Boolean(document.querySelector("dialog.pp-dialog[open]"))'), true, 'the dialog stays');
  await p.press('Escape');
  await p.wait(NO_DIALOG);
});

// ---------------------------------------------------------------- toast
test('toast: the words go to the polite region, the page keeps exactly two live regions, the toast leaves, Undo works', { skip, timeout: 120_000 }, async () => {
  const p = await page();
  await p.open('#/today');
  await p.wait(DRAWN);
  // #/today is still a legacy page, and on a legacy page the shell keeps #toasts as a polite region for the v1 helpers: so the baseline is
  // whatever the page has now, and the toast region must add nothing to it (it is its own plain box, not inside #toasts).
  const before = (await p.run(liveRegions)).sort();
  assert.ok(before.includes('announce-polite') && before.includes('alert-region'), `the shell's two regions are there (${before.join(', ')})`);
  await p.run(showToast, { message: 'Saved', duration: 700 });
  await p.wait('document.getElementById("announce-polite").textContent === "Saved"', 5_000); // announce() writes the sentence ~50 ms after it empties the region
  assert.equal(await p.evalJs('document.getElementById("alert-region").textContent'), '', 'never the assertive region');
  assert.deepEqual((await p.run(liveRegions)).sort(), before, 'after: the toast added no live region');
  assert.equal(await p.evalJs('document.querySelector(".pp-toasts").closest("#toasts")'), null, 'and it is not inside the v1 #toasts region, so nothing is read twice');
  assert.ok((await p.run(rectOf, '.pp-toast')).h > 0, 'visible');
  await p.wait('document.querySelectorAll(".pp-toast").length === 0', 5_000);
  // a toast with an action never times out (WCAG 2.2.1): the region's duration is 0.3 s here and the toast is still there after 1.2 s
  await p.run(showToast, { message: 'Moved', duration: 300, undo: true });
  await p.wait('document.getElementById("announce-polite").textContent === "Moved. Undo is available"', 5_000);
  await p.sleep(1200);
  assert.equal(await p.evalJs('document.querySelectorAll(".pp-toast").length'), 1, 'still there');
  const undo = await p.run(rectOf, '.pp-toast__undo');
  await p.click(undo.x, undo.y);
  await p.wait('window.__undone === true');
  assert.equal(await p.evalJs('document.querySelectorAll(".pp-toast").length'), 0);
});

test('toast: raised while a dialog is open, it waits and shows after the dialog closes', { skip, timeout: 120_000 }, async () => {
  const p = await page();
  await p.open('#/today');
  await p.wait(DRAWN);
  await p.run(fixture);
  await p.run(openDialogIn);
  await p.run(showToast, { message: 'Saved under a dialog', duration: 60_000 });
  await p.sleep(300);
  assert.equal(await p.evalJs('document.querySelectorAll(".pp-toast").length'), 0, 'not shown under the modal');
  await p.press('Escape');
  await p.wait(NO_DIALOG);
  await p.wait('document.querySelectorAll(".pp-toast").length === 1', 5_000);
  await p.wait('document.getElementById("announce-polite").textContent === "Saved under a dialog"', 5_000);
});

// ---------------------------------------------------------------- a11y fix round: scrolling body and sideways tabs
test('dialog: a body that overflows is a focusable region the keyboard can scroll; a short one is plain', { skip, timeout: 120_000 }, async () => {
  const p = await page();
  await p.open('#/today', { width: 390 });
  await p.wait(DRAWN);
  await p.run(fixture);
  await p.run(openDialogIn);
  assert.equal(await p.evalJs('document.querySelector(".pp-dialog__body").hasAttribute("tabindex")'), false, 'two buttons fit: plain');
  await p.press('Escape');
  await p.wait(NO_DIALOG);
  await p.run(openLongDialog);
  await p.sleep(300);
  const attrs = await p.evalJs(`(() => { const b = document.querySelector('.pp-dialog__body'); return { tabindex: b.getAttribute('tabindex'), role: b.getAttribute('role'), named: b.getAttribute('aria-labelledby') === document.querySelector('.pp-dialog__title').id, scrolls: b.scrollHeight > b.clientHeight }; })()`);
  assert.deepEqual(attrs, { tabindex: '0', role: 'region', named: true, scrolls: true });
  await p.press('Tab');
  assert.equal((await p.run(where)).text, 'Close');
  await p.press('Tab');
  assert.equal(await p.evalJs('document.activeElement.classList.contains("pp-dialog__body")'), true, 'Tab reaches the scrolling body');
  for (let i = 0; i < 4; i += 1) await p.press('ArrowDown');
  // Chrome scrolls with the keyboard by an ANIMATION (smooth scrolling): reading scrollTop in the same instant as the last key press can
  // still say 0. Wait for it (4 s at most); a body that really cannot be scrolled by the keyboard still fails, and says why.
  const scrolled = await p.wait('document.querySelector(".pp-dialog__body").scrollTop > 0', 4_000).then(() => true, () => false);
  const diag = await p.evalJs(`(() => { const b = document.querySelector('.pp-dialog__body'); return { focusIsBody: document.activeElement === b, scrollTop: b.scrollTop, scrollHeight: b.scrollHeight, clientHeight: b.clientHeight, overflowY: getComputedStyle(b).overflowY }; })()`);
  assert.ok(scrolled, `arrow keys scroll it (${JSON.stringify(diag)})`);
  await p.press('Escape');
  await p.wait(NO_DIALOG);
});

test('tabs: a tab reached by the keyboard is scrolled into view inside a tablist that scrolls sideways', { skip, timeout: 120_000 }, async () => {
  const p = await page();
  await p.open('#/today', { width: 390 });
  await p.wait(DRAWN);
  await p.run(fixture);
  await p.run(mountManyTabs);
  await p.press('End');
  const seen = await p.evalJs(`(() => { const list = document.querySelector('.pp-tabs__list').getBoundingClientRect(); const tab = document.activeElement.getBoundingClientRect(); return { last: document.activeElement.dataset.tab, inside: tab.left >= list.left - 1 && tab.right <= list.right + 1, scrolled: document.querySelector('.pp-tabs__list').scrollLeft > 0 }; })()`);
  assert.deepEqual(seen, { last: 't11', inside: true, scrolled: true });
});

test('toast: on a phone it sits above the bottom bar', { skip, timeout: 120_000 }, async () => {
  const p = await page();
  await p.open('#/today', { width: 390 });
  await p.wait(DRAWN);
  await p.run(showToast, { message: 'Saved', duration: 60_000 });
  const toast = await p.run(rectOf, '.pp-toast');
  const bar = await p.run(rectOf, '#bottom-nav');
  assert.ok(toast.bottom <= bar.top + 1, `toast bottom ${toast.bottom} is above the bar top ${bar.top}`);
});

// ---------------------------------------------------------------- reduced motion
test('reduced motion: no running animation with a dialog and a toast on screen (and a control run that does animate)', { skip, timeout: 120_000 }, async () => {
  const p = await page();
  try {
    await p.reduceMotion(false);
    await p.open('#/today');
    await p.wait(DRAWN);
    assert.ok(await p.run(dialogAnimations) > 0, 'control: the entrance animations run when motion is allowed');
    await p.reduceMotion(true);
    await p.open('#/today');
    await p.wait(DRAWN);
    assert.equal(await p.run(dialogAnimations), 0);
  } finally {
    await p.reduceMotion(false);
  }
});
