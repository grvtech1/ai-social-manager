// R4-V2 P3-B2: pp-tabs (APG Tabs: roving tabindex, arrows, Home/End, ?tab=) and pp-menu (APG menu button: aria-expanded, arrows, Home/End,
// Esc, focus back to the button), dependency-free on the small fake DOM in test/v2-fake-dom.mjs. The real-browser run is test/v2-widgets-browser.test.js.
// Run: node --test test/v2-tabs-menu-logic.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { shellDocument, press, clickAt, FakeEvent } from './v2-fake-dom.mjs';
import { createTabs, nextTabIndex } from '../public/v2/ui/pp-tabs.js';
import { createMenu } from '../public/v2/ui/pp-menu.js';
import { openDialog } from '../public/v2/ui/pp-dialog.js';

// ------------------------------------------------------------------ tabs
const TABS = [
  { id: 'details', label: 'Details', panel: 'Details body' },
  { id: 'checks', label: 'Checks', panel: 'Checks body' },
  { id: 'schedule', label: 'Schedule', panel: 'Schedule body' },
];
function tabsPage({ url = null, ...extra } = {}) {
  const s = shellDocument();
  const writes = [];
  const t = createTabs({ doc: s.doc, label: 'Video sections', tabs: TABS, readParam: () => url, writeParam: (v) => writes.push(v), ...extra });
  assert.ok(t.el, 'createTabs returns an element');
  s.view.append(t.el);
  const tabs = () => Array.from(t.el.querySelectorAll('[role="tab"]'));
  const panels = () => Array.from(t.el.querySelectorAll('[role="tabpanel"]'));
  return { ...s, t, writes, tabs, panels };
}
const selectedIds = (p) => p.tabs().filter((x) => x.getAttribute('aria-selected') === 'true').map((x) => x.getAttribute('data-tab'));
const visiblePanels = (p) => p.panels().filter((x) => !x.hidden).map((x) => x.textContent);

test('tabs: a tablist named by its label, tabs wired to panels both ways (aria-controls, aria-labelledby)', () => {
  const p = tabsPage();
  const list = p.t.el.querySelector('[role="tablist"]');
  assert.equal(list.getAttribute('aria-label'), 'Video sections');
  assert.deepEqual(p.tabs().map((x) => x.textContent), ['Details', 'Checks', 'Schedule']);
  p.tabs().forEach((tab, i) => {
    const panel = p.panels()[i];
    assert.equal(tab.getAttribute('aria-controls'), panel.id);
    assert.equal(panel.getAttribute('aria-labelledby'), tab.id);
    assert.equal(tab.getAttribute('type'), 'button');
  });
  assert.equal(new Set([...p.tabs(), ...p.panels()].map((x) => x.id)).size, 6, 'ids are unique');
});

test('tabs: roving tabindex (the selected tab is the one tab stop) and only the selected panel is shown', () => {
  const p = tabsPage();
  assert.deepEqual(p.tabs().map((x) => x.getAttribute('tabindex')), ['0', '-1', '-1']);
  assert.deepEqual(selectedIds(p), ['details']);
  assert.deepEqual(visiblePanels(p), ['Details body']);
  assert.ok(p.panels().every((x) => x.getAttribute('tabindex') === '0'), 'a panel with no control in it can still be reached');
});

test('tabs: which tab starts selected — a valid ?tab= wins, then the selected option, then the first', () => {
  assert.deepEqual(selectedIds(tabsPage({ url: 'checks' })), ['checks']);
  assert.deepEqual(selectedIds(tabsPage({ url: 'nope' })), ['details'], 'an unknown value is ignored');
  assert.deepEqual(selectedIds(tabsPage({ selected: 'schedule' })), ['schedule']);
  assert.deepEqual(selectedIds(tabsPage({ url: 'checks', selected: 'schedule' })), ['checks']);
  const p = tabsPage({ url: 'checks' });
  assert.deepEqual(visiblePanels(p), ['Checks body']);
  assert.deepEqual(p.tabs().map((x) => x.getAttribute('tabindex')), ['-1', '0', '-1']);
  assert.deepEqual(p.writes, [], 'reading the address writes nothing back');
});

test('tabs: nextTabIndex — arrows wrap, Home and End jump, other keys do nothing', () => {
  assert.equal(nextTabIndex(3, 0, 'ArrowRight'), 1);
  assert.equal(nextTabIndex(3, 2, 'ArrowRight'), 0);
  assert.equal(nextTabIndex(3, 0, 'ArrowLeft'), 2);
  assert.equal(nextTabIndex(3, 1, 'ArrowLeft'), 0);
  assert.equal(nextTabIndex(3, 1, 'Home'), 0);
  assert.equal(nextTabIndex(3, 1, 'End'), 2);
  assert.equal(nextTabIndex(3, 1, 'ArrowDown'), null);
  assert.equal(nextTabIndex(3, 1, 'a'), null);
  assert.equal(nextTabIndex(0, 0, 'ArrowRight'), null);
});

test('tabs: ← → Home End move focus AND selection, and write ?tab=', () => {
  const p = tabsPage();
  p.tabs()[0].focus();
  press(p.doc, 'ArrowRight');
  assert.equal(p.doc.activeElement, p.tabs()[1]);
  assert.deepEqual(selectedIds(p), ['checks']);
  assert.deepEqual(visiblePanels(p), ['Checks body']);
  assert.deepEqual(p.tabs().map((x) => x.getAttribute('tabindex')), ['-1', '0', '-1']);
  press(p.doc, 'End');
  assert.deepEqual(selectedIds(p), ['schedule']);
  press(p.doc, 'ArrowRight');
  assert.deepEqual(selectedIds(p), ['details'], 'wraps from the last to the first');
  press(p.doc, 'ArrowLeft');
  assert.deepEqual(selectedIds(p), ['schedule'], 'and back');
  press(p.doc, 'Home');
  assert.deepEqual(selectedIds(p), ['details']);
  assert.equal(p.doc.activeElement, p.tabs()[0]);
  assert.deepEqual(p.writes, ['checks', 'schedule', 'details', 'schedule', 'details']);
});

test('tabs: a tab reached by the keyboard is scrolled into view (the tablist scrolls sideways), "nearest" so nothing jumps when it is visible', () => {
  const p = tabsPage();
  p.tabs()[0].focus();
  press(p.doc, 'ArrowRight');
  assert.deepEqual(p.tabs()[1].scrolls, [{ block: 'nearest', inline: 'nearest' }]);
  press(p.doc, 'End');
  assert.equal(p.tabs()[2].scrolls.length, 1);
  assert.equal(p.tabs()[0].scrolls.length, 0, 'tabs not moved to are left alone');
  p.tabs()[0].click();
  assert.equal(p.tabs()[0].scrolls.length, 0, 'a click needs no scroll: the pointer is already on it');
});

test('tabs: arrows typed inside a panel (a text field) do not switch tabs; nor do Alt, Ctrl or Meta + arrow', () => {
  const s = tabsPage({ url: 'checks' }); // not the first tab: a stray ArrowRight that wrapped to the start would show
  const input = s.doc.createElement('input');
  s.panels()[1].append(input);
  input.focus();
  press(s.doc, 'ArrowRight');
  assert.deepEqual(selectedIds(s), ['checks']);
  s.tabs()[1].focus();
  for (const mod of ['altKey', 'ctrlKey', 'metaKey']) press(s.doc, 'ArrowRight', { [mod]: true });
  assert.deepEqual(selectedIds(s), ['checks'], 'Alt+Left is the browser Back, so modified arrows are left alone');
  assert.deepEqual(s.writes, []);
});

test('tabs: a click selects, calls onSelect and writes ?tab=; clicking the selected tab does nothing', () => {
  const picked = [];
  const p = tabsPage({ onSelect: (id) => picked.push(id) });
  p.tabs()[1].click();
  assert.deepEqual(selectedIds(p), ['checks']);
  p.tabs()[1].click();
  assert.deepEqual(picked, ['checks']);
  assert.deepEqual(p.writes, ['checks']);
});

test('tabs: select(id) works from code, ignores an unknown id, and param:null keeps the address alone', () => {
  const p = tabsPage({ param: null });
  p.t.select('schedule');
  assert.deepEqual(selectedIds(p), ['schedule']);
  assert.equal(p.t.selectedId(), 'schedule');
  p.t.select('nope');
  assert.equal(p.t.selectedId(), 'schedule');
  assert.deepEqual(p.writes, [], 'no param, no writes');
  const q = tabsPage({ url: 'checks' });
  q.t.select('schedule');
  assert.deepEqual(q.writes, ['schedule']);
});

test('tabs: panels take text, a node or a function; text is never markup; two tab sets get different ids', () => {
  const s = shellDocument();
  const node = s.doc.createElement('p');
  node.textContent = 'node';
  const a = createTabs({ doc: s.doc, label: 'A', tabs: [{ id: 'x', label: '<b>x</b>', panel: '<i>text</i>' }, { id: 'y', label: 'y', panel: node }, { id: 'z', label: 'z', panel: (el) => { el.textContent = 'built'; } }] });
  const b = createTabs({ doc: s.doc, label: 'B', tabs: [{ id: 'x', label: 'x', panel: 'x' }] });
  s.view.append(a.el, b.el);
  assert.equal(a.el.querySelectorAll('b, i').length, 0, 'no markup from a label or a string panel');
  assert.equal(a.el.querySelectorAll('[role="tabpanel"]')[1].querySelector('p'), node);
  assert.equal(a.el.querySelectorAll('[role="tabpanel"]')[2].textContent, 'built');
  const ids = [...a.el.querySelectorAll('[id]'), ...b.el.querySelectorAll('[id]')].map((e) => e.id);
  assert.equal(new Set(ids).size, ids.length);
});

test('tabs: refuses a tab set that cannot work (no tabs, a duplicate id)', () => {
  const s = shellDocument();
  assert.throws(() => createTabs({ doc: s.doc, label: 'A', tabs: [] }), TypeError);
  assert.throws(() => createTabs({ doc: s.doc, label: 'A', tabs: [{ id: 'a', label: 'A', panel: '' }, { id: 'a', label: 'B', panel: '' }] }), TypeError);
  assert.throws(() => createTabs({ doc: s.doc, tabs: TABS }), TypeError, 'a tablist needs a name');
});

// ------------------------------------------------------------------ menu
const ITEMS = [{ id: 'rename', label: 'Rename' }, { id: 'copy', label: 'Copy link' }, { id: 'delete', label: 'Delete video', danger: true }];
function menuPage(extra = {}) {
  const s = shellDocument();
  const picked = [];
  const m = createMenu({
    doc: s.doc, label: 'More actions', trigger: '…', items: ITEMS,
    onSelect: (id) => picked.push({ id, focusWasOnButton: s.doc.activeElement === m.button }), ...extra,
  });
  assert.ok(m.el, 'createMenu returns an element');
  const before = s.doc.createElement('button');
  const after = s.doc.createElement('button');
  s.view.append(before, m.el, after);
  const items = () => Array.from(m.listEl.querySelectorAll('[role="menuitem"]'));
  return { ...s, m, picked, before, after, items };
}

test('menu: closed — a button with aria-haspopup and aria-expanded=false that names the list; the list is hidden', () => {
  const p = menuPage();
  const { button, listEl } = p.m;
  assert.equal(button.getAttribute('aria-haspopup'), 'menu');
  assert.equal(button.getAttribute('aria-expanded'), 'false');
  assert.equal(button.getAttribute('aria-controls'), listEl.id);
  assert.equal(button.getAttribute('aria-label'), 'More actions', 'the visible text is an icon, the name is the label');
  assert.equal(listEl.getAttribute('role'), 'menu');
  assert.equal(listEl.getAttribute('aria-label'), 'More actions');
  assert.equal(listEl.hidden, true);
  assert.deepEqual(p.items().map((x) => x.textContent), ['Rename', 'Copy link', 'Delete video']);
  assert.ok(p.items().every((x) => x.getAttribute('tabindex') === '-1'), 'items are not tab stops');
  assert.equal(p.items()[2].getAttribute('data-danger'), '');
  assert.equal(p.m.isOpen(), false);
});

test('menu: without a trigger the button shows the label as its text', () => {
  const s = shellDocument();
  const m = createMenu({ doc: s.doc, label: 'Actions', items: ITEMS, onSelect() {} });
  assert.equal(m.button.textContent, 'Actions');
  assert.equal(m.button.getAttribute('aria-label'), null);
});

test('menu: a click opens it with focus on the first item; a second click closes it and focus stays on the button', () => {
  const p = menuPage();
  p.m.button.focus();
  p.m.button.click();
  assert.equal(p.m.isOpen(), true);
  assert.equal(p.m.button.getAttribute('aria-expanded'), 'true');
  assert.equal(p.m.listEl.hidden, false);
  assert.equal(p.doc.activeElement, p.items()[0]);
  p.m.button.click();
  assert.equal(p.m.isOpen(), false);
  assert.equal(p.m.button.getAttribute('aria-expanded'), 'false');
  assert.equal(p.doc.activeElement, p.m.button);
});

test('menu: ArrowDown on the button opens at the first item, ArrowUp at the last', () => {
  const p = menuPage();
  p.m.button.focus();
  press(p.doc, 'ArrowDown');
  assert.equal(p.doc.activeElement, p.items()[0]);
  press(p.doc, 'Escape');
  press(p.doc, 'ArrowUp');
  assert.equal(p.doc.activeElement, p.items()[2]);
});

test('menu: arrows move and wrap, Home and End jump', () => {
  const p = menuPage();
  p.m.open();
  press(p.doc, 'ArrowDown');
  assert.equal(p.doc.activeElement, p.items()[1]);
  press(p.doc, 'ArrowDown');
  press(p.doc, 'ArrowDown');
  assert.equal(p.doc.activeElement, p.items()[0], 'wraps from the last to the first');
  press(p.doc, 'ArrowUp');
  assert.equal(p.doc.activeElement, p.items()[2], 'and back');
  press(p.doc, 'Home');
  assert.equal(p.doc.activeElement, p.items()[0]);
  press(p.doc, 'End');
  assert.equal(p.doc.activeElement, p.items()[2]);
});

test('menu: Esc closes it, puts focus on the button and tells the page the key was used', () => {
  const p = menuPage();
  p.m.open();
  let seen = null;
  p.doc.addEventListener('keydown', (e) => { seen = e.defaultPrevented; });
  press(p.doc, 'Escape');
  assert.equal(p.m.isOpen(), false);
  assert.equal(p.m.button.getAttribute('aria-expanded'), 'false');
  assert.equal(p.doc.activeElement, p.m.button);
  assert.equal(seen, true, 'a dialog around the menu sees the key as already handled');
});

test('menu: Enter, Space and a click on an item choose it — the menu is already closed and focus is on the button when onSelect runs', () => {
  const p = menuPage();
  p.m.open();
  press(p.doc, 'ArrowDown');
  press(p.doc, 'Enter');
  p.m.open();
  press(p.doc, ' ');
  p.m.open();
  p.items()[2].click();
  assert.deepEqual(p.picked, [{ id: 'copy', focusWasOnButton: true }, { id: 'rename', focusWasOnButton: true }, { id: 'delete', focusWasOnButton: true }]);
  assert.equal(p.m.isOpen(), false);
});

test('menu: Tab closes it and the browser then moves on from the button (Shift+Tab goes back)', () => {
  const p = menuPage();
  p.m.open();
  press(p.doc, 'Tab');
  assert.equal(p.m.isOpen(), false);
  assert.equal(p.doc.activeElement, p.after, 'on to the next control after the button');
  p.m.open();
  press(p.doc, 'Tab', { shiftKey: true });
  assert.equal(p.m.isOpen(), false);
  assert.equal(p.doc.activeElement, p.before);
});

test('menu: a press outside closes it without taking focus; focus moving elsewhere closes it too; no listener is left on the page', () => {
  const p = menuPage();
  p.m.open();
  assert.ok(p.doc.listenerCount('pointerdown') > 0, 'listening while open');
  p.after.dispatchEvent(new FakeEvent('pointerdown'));
  assert.equal(p.m.isOpen(), false);
  assert.notEqual(p.doc.activeElement, p.m.button, 'focus is not pulled back to the button');
  assert.equal(p.doc.listenerCount('pointerdown'), 0, 'not listening when closed');
  p.m.open();
  p.after.focus();
  assert.equal(p.m.isOpen(), false);
  p.m.open();
  clickAt(p.items()[0]);
  assert.equal(p.m.isOpen(), false);
  for (let i = 0; i < 5; i += 1) { p.m.open(); p.m.close(); }
  assert.equal(p.doc.listenerCount('pointerdown'), 0);
  assert.equal(p.doc.listenerCount('focusin'), 0);
});

test('menu: inside a dialog, Esc closes the menu first and the dialog only on the next Esc', () => {
  const p = menuPage();
  const m = createMenu({ doc: p.doc, label: 'In dialog', trigger: '…', items: ITEMS, onSelect() {} });
  const d = openDialog({ doc: p.doc, title: 'Versions', content: m.el, closeLabel: 'Close' });
  m.button.focus();
  m.open();
  press(p.doc, 'Escape');
  assert.equal(m.isOpen(), false);
  assert.equal(d.isOpen(), true, 'the dialog stays');
  assert.equal(p.doc.activeElement, m.button);
  press(p.doc, 'Escape');
  assert.equal(d.isOpen(), false);
});

test('menu: item and trigger text is text, never markup', () => {
  const s = shellDocument();
  const m = createMenu({ doc: s.doc, label: '<b>x</b>', trigger: '<i>i</i>', items: [{ id: 'a', label: '<img src=x onerror=1>' }], onSelect() {} });
  assert.equal(m.el.querySelectorAll('b, i, img').length, 0);
});

test('menu: refuses a menu with no items or no name', () => {
  const s = shellDocument();
  assert.throws(() => createMenu({ doc: s.doc, label: 'x', items: [], onSelect() {} }), TypeError);
  assert.throws(() => createMenu({ doc: s.doc, items: ITEMS, onSelect() {} }), TypeError);
});
