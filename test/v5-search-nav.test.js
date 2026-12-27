// App v5: where a picked line of the top bar's search leads. Typing moves nothing any more (the list opens instead: test/v5-find.test.js,
// test/v5-find-browser.test.js); a screen with unsaved work is asked by the router, or by the browser on a move out of the app.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createSearchNav } from '../public/v5/core/search-nav.js';
import { createRouter } from '../public/v5/core/router.js';
import { mountTopBar } from '../public/v5/ui/top-bar.js';

const rig = () => {
  const loaded = [];
  const win = { location: { hash: '#/home', assign: (to) => loaded.push(to) } };
  return { win, loaded, go: createSearchNav({ win }) };
};

test('a place in the app is a move of the address; the older look is loaded as a page of its own', () => {
  const { win, loaded, go } = rig();
  go('#/settings/voice?field=x');
  assert.equal(win.location.hash, '#/settings/voice?field=x');
  assert.deepEqual(loaded, []);
  go('/?ui=2&to=posts');
  assert.deepEqual(loaded, ['/?ui=2&to=posts']);
  assert.equal(win.location.hash, '#/settings/voice?field=x');
});

test('typing in the box only hands the words on: the address stays until he picks', () => {
  const heard = [];
  const listeners = {};
  const field = { value: 'gem', addEventListener: (type, fn) => { listeners[type] = fn; } };
  const el = { innerHTML: '', querySelector: (q) => (q === '#search' ? field : { innerHTML: '' }) };
  const win = { location: { hash: '#/results' }, addEventListener() {} };
  mountTopBar(el, { doc: { addEventListener() {} }, win, onSearch: (text) => heard.push(text) });
  listeners.input();
  assert.deepEqual(heard, ['gem']);
  assert.equal(win.location.hash, '#/results');
  assert.equal(listeners.keydown, undefined, 'Enter belongs to the list');
});

test('a screen with unsaved work still asks before a picked line takes him away', async () => {
  const win = { location: { hash: '#/home' }, listeners: [], addEventListener(_, fn) { this.listeners.push(fn); }, removeEventListener() {} };
  const view = { innerHTML: '', setAttribute() {}, removeAttribute() {}, querySelector: () => null };
  const asked = [];
  const shown = [];
  const page = async () => ({ mount: () => () => {} });
  createRouter({ routes: { home: page, results: page }, view, win, leave: { get: () => (move) => { asked.push(move.to); return false; }, clear() {} }, index: () => null, restore: (h) => { win.location.hash = h; }, onShown: (name) => shown.push(name) });
  await new Promise((r) => setTimeout(r, 5));
  createSearchNav({ win })('#/results');
  win.listeners.forEach((fn) => fn());
  await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual(asked, ['#/results']);
  assert.deepEqual(shown, ['home'], 'he said no: the screen stays');
  assert.equal(win.location.hash, '#/home');
});
