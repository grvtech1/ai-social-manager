// R4-V2 P3-B3: the global keys (plan 2.6) as logic. Dependency-free: a fake document stands in for the page.
// Rule under test: no shortcut fires while typing in a field, while a dialog is open, or on the editor and recording routes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createKeys, isTyping, createSingleKeys, SINGLE_KEYS_STORAGE } from '../public/v2/core/keys.js';

function setup({ route = 'today', dialog = false, prompter = false, keysOff = false, clock = { t: 1000 }, singleKeys } = {}) {
  const calls = [];
  const listeners = new Set();
  const doc = {
    documentElement: { dataset: { route } },
    querySelector: (sel) => ((dialog && sel.includes('dialog[open]')) || (prompter && sel.includes('.prompter')) || (keysOff && sel.includes('[data-keys="off"]')) ? {} : null),
    addEventListener: (type, fn) => { if (type === 'keydown') listeners.add(fn); },
    removeEventListener: (type, fn) => { if (type === 'keydown') listeners.delete(fn); },
  };
  const actions = {
    search: () => calls.push('search'),
    keys: () => calls.push('keys'),
    newVideo: () => calls.push('new'),
    go: (hash) => calls.push(`go ${hash}`),
  };
  const keys = createKeys({ doc, actions, singleKeys, now: () => clock.t });
  const press = (key, extra = {}) => {
    const e = { key, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, isComposing: false, defaultPrevented: false, target: { tagName: 'BODY' }, ...extra, preventDefault() { this.defaultPrevented = true; } };
    for (const fn of [...listeners]) fn(e);
    return e;
  };
  return { calls, press, keys, listeners, clock };
}

test('Ctrl+K and Cmd+K open the command bar and stop the browser default; "/" does too', () => {
  const t = setup();
  assert.equal(t.press('k', { ctrlKey: true }).defaultPrevented, true);
  t.press('K', { metaKey: true });
  assert.equal(t.press('/').defaultPrevented, true);
  assert.deepEqual(t.calls, ['search', 'search', 'search']);
});

test('"?" opens the keys sheet and "n" starts a new video; Ctrl+N and Alt+K do nothing', () => {
  const t = setup();
  t.press('?', { shiftKey: true });
  t.press('n');
  t.press('N');
  t.press('n', { ctrlKey: true });
  t.press('k', { altKey: true });
  assert.deepEqual(t.calls, ['keys', 'new', 'new']);
});

test('G then a letter goes to a page: T V D I S', () => {
  const t = setup();
  for (const [k, hash] of [['t', '#/today'], ['v', '#/videos'], ['d', '#/ideas'], ['i', '#/inbox'], ['s', '#/stats']]) {
    t.press('g');
    t.press(k);
    assert.equal(t.calls.at(-1), `go ${hash}`);
  }
  assert.equal(t.calls.length, 5);
});

test('G sequence: a wrong second key, a late second key, and a second G all behave', () => {
  const t = setup();
  t.press('g'); t.press('x'); t.press('t');
  assert.deepEqual(t.calls, [], 'g, x, t: the x broke the sequence');
  t.press('g'); t.clock.t += 2000; t.press('t');
  assert.deepEqual(t.calls, [], 'too late');
  t.press('g'); t.press('g'); t.press('t');
  assert.deepEqual(t.calls, ['go #/today'], 'a second g restarts the wait');
  t.press('t');
  assert.equal(t.calls.length, 1, 'the sequence is used up');
});

test('nothing fires while typing in a field, not even Ctrl+K', () => {
  const t = setup();
  const targets = [
    { tagName: 'INPUT' }, { tagName: 'TEXTAREA' }, { tagName: 'SELECT' }, { tagName: 'DIV', isContentEditable: true },
    { tagName: 'DIV', closest: (sel) => (sel.includes('role="combobox"') ? {} : null) },
  ];
  for (const target of targets) {
    assert.equal(isTyping(target), true);
    for (const [k, extra] of [['k', { ctrlKey: true }], ['/', {}], ['?', {}], ['n', {}], ['g', {}], ['t', {}]]) t.press(k, { ...extra, target });
  }
  assert.deepEqual(t.calls, []);
  assert.equal(isTyping({ tagName: 'BODY' }), false);
  assert.equal(isTyping({ tagName: 'A' }), false);
  assert.equal(isTyping(null), false);
});

test('typing a G in a field does not arm the sequence', () => {
  const t = setup();
  t.press('g', { target: { tagName: 'INPUT' } });
  t.press('t');
  assert.deepEqual(t.calls, []);
});

test('nothing fires while a dialog is open or on the editor and recording routes', () => {
  const open = setup({ dialog: true });
  open.press('k', { ctrlKey: true }); open.press('/'); open.press('?'); open.press('n');
  assert.deepEqual(open.calls, []);
  for (const route of ['edit', 'record']) {
    const t = setup({ route });
    t.press('k', { ctrlKey: true }); t.press('n'); t.press('?');
    assert.deepEqual(t.calls, [], route);
  }
});

test('an event that is already handled or is part of an IME composition is ignored; unknown keys pass through', () => {
  const t = setup();
  t.press('n', { defaultPrevented: true });
  t.press('n', { isComposing: true });
  const e = t.press('x');
  assert.equal(e.defaultPrevented, false);
  assert.deepEqual(t.calls, []);
});

test('destroy() removes the listener', () => {
  const t = setup();
  assert.equal(t.listeners.size, 1);
  t.keys.destroy();
  assert.equal(t.listeners.size, 0);
  t.press('n');
  assert.deepEqual(t.calls, []);
});

// ── WCAG 2.1.4: the single-key shortcuts can be turned off (per browser) ──────
const memoryStorage = (start = {}) => {
  const data = { ...start };
  return { getItem: (k) => (k in data ? data[k] : null), setItem: (k, v) => { data[k] = String(v); }, removeItem: (k) => { delete data[k]; }, data };
};

test('single keys: on by default; the choice is kept under one storage key and shown on <html>', () => {
  const storage = memoryStorage();
  const root = { dataset: {} };
  const sw = createSingleKeys({ storage, root });
  assert.equal(sw.isOn(), true);
  assert.equal(root.dataset.singleKeys, 'on');
  sw.set(false);
  assert.equal(sw.isOn(), false);
  assert.equal(storage.data[SINGLE_KEYS_STORAGE], '0');
  assert.equal(root.dataset.singleKeys, 'off');
  assert.equal(createSingleKeys({ storage, root: { dataset: {} } }).isOn(), false, 'a new page load remembers it');
  sw.set(true);
  assert.equal(sw.isOn(), true);
  assert.equal(SINGLE_KEYS_STORAGE in storage.data, false, 'on is the default: nothing stored');
});

test('single keys: blocked storage (throws) still works for this page', () => {
  const blocked = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); }, removeItem() { throw new Error('blocked'); } };
  const sw = createSingleKeys({ storage: blocked, root: { dataset: {} } });
  assert.equal(sw.isOn(), true);
  sw.set(false);
  assert.equal(sw.isOn(), false);
  assert.equal(createSingleKeys({ storage: null, root: { dataset: {} } }).isOn(), true, 'no storage at all: on');
});

test('single keys off: N, /, ?, G then T do nothing; Ctrl+K still opens search; on again brings them back', () => {
  const sw = createSingleKeys({ storage: memoryStorage(), root: { dataset: {} } });
  const t = setup({ singleKeys: sw });
  sw.set(false);
  t.press('n'); t.press('/'); t.press('?'); t.press('g'); t.press('t');
  assert.deepEqual(t.calls, []);
  assert.equal(t.press('k', { ctrlKey: true }).defaultPrevented, true);
  assert.deepEqual(t.calls, ['search']);
  sw.set(true);
  t.press('n');
  assert.deepEqual(t.calls, ['search', 'new']);
});

test('single keys off does not leave a half-typed G sequence armed', () => {
  const sw = createSingleKeys({ storage: memoryStorage(), root: { dataset: {} } });
  const t = setup({ singleKeys: sw });
  t.press('g');
  sw.set(false);
  t.press('t');
  sw.set(true);
  t.press('t');
  assert.deepEqual(t.calls, []);
});

// ── v1 overlays that are not dialogs: the teleprompter, and anything that says data-keys="off" ──
test('nothing fires over the v1 teleprompter (.prompter)', () => {
  const t = setup({ prompter: true });
  t.press('n'); t.press('k', { ctrlKey: true }); t.press('/'); t.press('?'); t.press('g'); t.press('t');
  assert.deepEqual(t.calls, []);
});

test('nothing fires while any element on the page says data-keys="off"', () => {
  const off = setup({ keysOff: true });
  off.press('n'); off.press('k', { ctrlKey: true }); off.press('?');
  assert.deepEqual(off.calls, []);
  const on = setup();
  on.press('n');
  assert.deepEqual(on.calls, ['new'], 'without the marker the keys work');
});
