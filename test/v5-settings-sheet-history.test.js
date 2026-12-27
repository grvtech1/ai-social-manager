// Settings on a phone (release 11): Back goes from an open section to the list; a wide window adds no step; and a section that works at once has no Save bar.
// A stand-in history with the same address on every step, as the browser keeps it; no browser, no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mountSheetHistory, withSheet } from '../public/v5/features/settings/sheet-history.js';
import { waitsForSave } from '../public/v5/features/settings/settings.model.js';
import { barView } from '../public/v5/features/settings/settings.view.js';
import { settings as W } from '../public/v5/strings/en.settings.js';

function phone({ narrow = true } = {}) {
  const steps = [null];
  let at = 0;
  const heard = new Set();
  const go = (n) => { if (steps[at + n] === undefined) return; at += n; for (const fn of heard) fn({ state: steps[at] }); };
  return {
    steps, at: () => at, location: { hash: '#/settings' }, matchMedia: () => ({ matches: narrow }),
    history: { get state() { return steps[at]; }, pushState(s) { steps.length = at + 1; steps.push(s); at += 1; }, back: () => go(-1), forward: () => go(1) },
    addEventListener: (_, fn) => heard.add(fn), removeEventListener: (_, fn) => heard.delete(fn), heard,
  };
}

test('Back on a phone: list -> section -> Back is the list again, and "All settings" does the same', () => {
  const win = phone();
  const seen = [];
  const h = mountSheetHistory({ win, onBack: (id) => { seen.push(id); } });
  h.opened(null, 'brand');
  assert.deepEqual(win.steps, [null, { set: 'brand' }]);
  h.opened('brand', 'voice');
  assert.equal(win.steps.length, 2, 'from section to section is the same step');
  win.history.back();
  assert.deepEqual(seen, [null]);
  h.opened(null, 'ai');
  assert.equal(h.back(), true);
  assert.deepEqual(seen, [null, null]);
  win.history.forward();
  assert.deepEqual(seen, [null, null, 'ai'], 'forward opens it again');
  h.destroy();
  assert.equal(win.heard.size, 0);
});

test('he stays when he says so, leaving Settings is not ours, and a wide window keeps its history', () => {
  const win = phone();
  const h = mountSheetHistory({ win, onBack: (id) => (id === null ? false : undefined) });
  h.opened(null, 'accounts');
  win.history.back();
  assert.equal(win.at(), 1, 'back on the section, where his words are');
  win.location.hash = '#/videos';
  win.history.back();
  assert.equal(win.at(), 0);
  const wide = phone({ narrow: false });
  const w = mountSheetHistory({ win: wide, onBack: () => {} });
  w.opened(null, 'brand');
  assert.equal(wide.steps.length, 1);
  assert.equal(w.back(), false);
});

test('coming back from a page that a section led to opens that section; an address with a section wins', () => {
  const win = phone();
  win.history.pushState({ set: 'operations' });
  assert.deepEqual(withSheet({ group: null, field: null }, win), { group: 'operations', field: null });
  assert.deepEqual(withSheet({ group: 'ai', field: null }, win), { group: 'ai', field: null });
  win.history.pushState({ set: 'constructor' });
  assert.deepEqual(withSheet({ group: null, field: null }, win), { group: null, field: null });
});

test('a section that works at once has no Save bar: one line says what waits, and leads to it', () => {
  assert.deepEqual(['accounts', 'personal', 'safety', 'operations'].map(waitsForSave), [false, false, false, false]);
  assert.deepEqual(['brand', 'voice', 'ai', 'system', 'rules', null].map(waitsForSave), [true, true, true, true, true, true]);
  const line = String(barView({ count: 2, elsewhere: 'brand' }));
  assert.doesNotMatch(line, /set-savebar|data-act/);
  assert.match(line, /2 changes in another section are not saved yet\. <button[^>]*data-go="brand"/);
  assert.equal(String(barView({ count: 0, elsewhere: 'brand' })), '');
  assert.match(String(barView({ count: 1 })), /set-savebar/);
  assert.ok(W.bar.elsewhere.one.startsWith('1 change '));
});
