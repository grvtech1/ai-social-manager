// R4-V2 P3-B3: the More sheet (built from DOM nodes, shown by pp-dialog) and the in-sheet status line, with the small fake DOM of
// test/v2-fake-dom.mjs. Dependency-free: no jsdom, no browser. Real Tab / Esc / focus return are in test/v2-shell-browser.test.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import { shellDocument, press, FakeEvent, fakeTimers } from './v2-fake-dom.mjs';
import { NAV } from '../public/v2/core/routes.js';
import { createSayer } from '../public/v2/ui/shell/rail.js';
import { moreSheetNode, createMoreSheet } from '../public/v2/ui/shell/bottom-nav.js';
import { createDialog } from '../public/v2/ui/pp-dialog.js';

const MORE = NAV.filter((n) => n.phone === 'more');

// ── the status line inside a sheet (a live region outside an open modal is not read) ──
test('createSayer: the line is emptied first, then written after a short gap, so the same words are spoken twice', () => {
  const { doc } = shellDocument();
  const el = doc.createElement('p');
  const timers = fakeTimers();
  const { say } = createSayer(el, timers);
  say('3 results');
  assert.equal(el.textContent, '', 'emptied at once');
  timers.advance(49);
  assert.equal(el.textContent, '');
  timers.advance(1);
  assert.equal(el.textContent, '3 results');
  say('3 results');
  assert.equal(el.textContent, '', 'cleared again, so a screen reader sees a change');
  timers.advance(50);
  assert.equal(el.textContent, '3 results');
});

test('createSayer: a newer line replaces one that has not been written yet; cancel() drops it', () => {
  const { doc } = shellDocument();
  const el = doc.createElement('p');
  const timers = fakeTimers();
  const { say, cancel } = createSayer(el, timers);
  say('first');
  say('second');
  timers.advance(60);
  assert.equal(el.textContent, 'second');
  say('third');
  cancel();
  timers.advance(100);
  assert.equal(el.textContent, '', 'cancelled: nothing written after the sheet closed');
  assert.equal(timers.pending(), 0);
});

// ── the sheet's content, built with createElement (no innerHTML) ──
test('moreSheetNode: the pages behind More, the open page marked, theme, keyboard help, backup line, a status line', () => {
  const { doc } = shellDocument();
  const { node, statusEl } = moreSheetNode(doc, { route: 'settings', backup: 'Backup OK at 02:31' });
  assert.equal(node.localName, 'nav');
  assert.ok(node.hasAttribute('data-more-sheet'));
  assert.equal(node.getAttribute('aria-label'), 'More pages');
  const links = Array.from(node.querySelectorAll('a'));
  assert.deepEqual(links.map((a) => a.getAttribute('href')), MORE.map((n) => n.hash));
  assert.deepEqual(links.map((a) => a.textContent), ['Calendar', 'Image posts', 'Stats', 'Automations', 'Media library', 'Settings']);
  assert.deepEqual(links.filter((a) => a.getAttribute('aria-current') === 'page').map((a) => a.getAttribute('href')), ['#/settings']);
  assert.equal(node.querySelector('a svg').getAttribute('aria-hidden'), 'true', 'icons are hidden from the screen reader');
  const theme = node.querySelector('[data-shell="theme"]');
  assert.equal(theme.localName, 'button');
  assert.equal(theme.getAttribute('type'), 'button');
  assert.ok(theme.className.split(' ').includes('more-theme'));
  const keys = node.querySelector('[data-action="keys"]');
  assert.equal(keys.textContent, 'Keyboard help');
  assert.equal(keys.getAttribute('aria-keyshortcuts'), '?');
  assert.equal(node.querySelector('[data-backup]').textContent, 'Backup OK at 02:31');
  assert.equal(statusEl.getAttribute('role'), 'status');
  assert.ok(statusEl.className.split(' ').includes('u-sr-only'));
  assert.ok(node.contains(statusEl));
});

test('moreSheetNode: no backup text, no line; the backup text is text, never markup', () => {
  const { doc } = shellDocument();
  assert.equal(moreSheetNode(doc, { route: 'today' }).node.querySelector('[data-backup]'), null);
  const { node } = moreSheetNode(doc, { route: 'today', backup: '<img src=x>' });
  assert.equal(node.querySelector('[data-backup]').textContent, '<img src=x>');
  assert.equal(node.querySelector('img'), null);
});

// ── createMoreSheet through pp-dialog ──
function setup({ route = 'stats' } = {}) {
  const s = shellDocument();
  const opener = s.doc.createElement('button');
  opener.textContent = 'More';
  const behind = s.doc.createElement('button');
  behind.textContent = 'Behind';
  s.view.append(opener, behind);
  opener.focus();
  const present = (title, content, { onClose }) => createDialog({ title, content, sheet: true, closeLabel: 'Close', onClose, doc: s.doc }).open();
  const more = createMoreSheet({ present, getRoute: () => route, getBackup: () => 'Backup OK at 02:31', doc: s.doc });
  return { ...s, opener, behind, more };
}

test('the More sheet opens in pp-dialog: titled, with its links, and the page behind is not reachable', async () => {
  const t = setup();
  await t.more.open();
  assert.equal(t.more.isOpen(), true);
  const dialog = t.doc.querySelector('dialog');
  assert.ok(dialog.open);
  assert.equal(dialog.getAttribute('data-sheet'), '');
  assert.equal(dialog.querySelector('.pp-dialog__title').textContent, 'More pages');
  assert.equal(dialog.querySelectorAll('[data-more-sheet] a').length, 6);
  t.behind.focus();
  assert.notEqual(t.doc.activeElement, t.behind, 'the page behind cannot take focus');
});

test('Tab from the last control wraps to the first; Shift+Tab from the first wraps to the last', async () => {
  const t = setup();
  await t.more.open();
  const dialog = t.doc.querySelector('dialog');
  const tabbables = Array.from(dialog.querySelectorAll('a[href], button')).filter((e) => e.tabIndex >= 0);
  assert.ok(tabbables.length >= 9, `X, 6 links, theme, keyboard help: ${tabbables.length}`);
  tabbables.at(-1).focus();
  press(t.doc, 'Tab');
  assert.equal(t.doc.activeElement, tabbables[0]);
  press(t.doc, 'Tab', { shiftKey: true });
  assert.equal(t.doc.activeElement, tabbables.at(-1));
});

test('Esc closes the sheet and focus returns to the More button', async () => {
  const t = setup();
  await t.more.open();
  press(t.doc, 'Escape');
  assert.equal(t.more.isOpen(), false);
  assert.equal(t.doc.querySelector('dialog'), null);
  assert.equal(t.doc.activeElement, t.opener);
});

test('close() closes it; opening twice shows one sheet', async () => {
  const t = setup();
  await Promise.all([t.more.open(), t.more.open()]);
  assert.equal(t.doc.querySelectorAll('dialog').length, 1);
  t.more.close();
  assert.equal(t.doc.querySelector('dialog'), null);
  assert.equal(t.more.isOpen(), false);
});

test('a close that arrives while the sheet is still loading closes it as soon as it is there', async () => {
  const s = shellDocument();
  const opener = s.doc.createElement('button');
  s.view.append(opener);
  opener.focus();
  let release;
  const gate = new Promise((r) => { release = r; });
  const present = async (title, content, { onClose }) => { await gate; return createDialog({ title, content, onClose, doc: s.doc }).open(); };
  const more = createMoreSheet({ present, getRoute: () => 'today', doc: s.doc });
  const opening = more.open();
  more.close();
  release();
  await opening;
  assert.equal(s.doc.querySelector('dialog'), null);
  assert.equal(more.isOpen(), false);
});

test('a button inside the sheet that starts another action (Keyboard help) closes the sheet first', async () => {
  const t = setup();
  await t.more.open();
  const keys = t.doc.querySelector('[data-more-sheet] [data-action="keys"]');
  t.doc.dispatchEvent(Object.assign(new FakeEvent('click'), { target: keys }));
  assert.equal(t.more.isOpen(), false);
  assert.equal(t.doc.querySelector('dialog'), null);
});

test('say() writes into the open sheet (the page-level region is inert behind a modal); after close it is a no-op', async () => {
  const t = setup();
  const timers = fakeTimers();
  const more = createMoreSheet({
    present: (title, content, { onClose }) => createDialog({ title, content, onClose, doc: t.doc }).open(),
    getRoute: () => 'stats', doc: t.doc, timers,
  });
  await more.open();
  more.say('Theme: Dark');
  timers.advance(60);
  assert.equal(t.doc.querySelector('dialog [role="status"]').textContent, 'Theme: Dark');
  more.close();
  assert.doesNotThrow(() => more.say('late'));
});
