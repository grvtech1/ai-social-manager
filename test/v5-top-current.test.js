// UI3 step 2 (review F20): on the screens that make one video (Script, Make, Edit, Check, Post) the top menu marks "Videos".
import test from 'node:test';
import assert from 'node:assert/strict';
import { currentPage, mountTopBar } from '../public/v5/ui/top-bar.js';

test('currentPage: the four places mark themselves, the one-video screens mark Videos', () => {
  assert.equal(currentPage(''), 'home');
  assert.equal(currentPage('home'), 'home');
  for (const name of ['videos', 'results', 'settings']) assert.equal(currentPage(name), name);
  for (const name of ['script', 'make', 'edit', 'review', 'post']) assert.equal(currentPage(name), 'videos', name);
  assert.equal(currentPage('nowhere'), null);
});

// A bar on a fake page: links remember which one has aria-current.
function fakeBar(hash) {
  const links = Object.fromEntries(['home', 'videos', 'results', 'settings'].map((p) => [p, { attrs: new Map(),
    setAttribute(k, v) { this.attrs.set(k, v); }, removeAttribute(k) { this.attrs.delete(k); } }]));
  const box = { addEventListener() {}, focus() {} };
  const el = { innerHTML: '', querySelector: (q) => (q === '#search' ? box : q === '.setup-link' ? { innerHTML: '' } : links[q.slice(1).replace('-link', '')]) };
  const win = { location: { hash }, listeners: [], addEventListener(type, fn) { this.listeners.push(fn); } };
  mountTopBar(el, { doc: { addEventListener() {} }, win });
  const marked = () => Object.keys(links).filter((p) => links[p].attrs.get('aria-current') === 'page');
  return { win, marked };
}

test('the bar marks Videos on a one-video screen and follows the address', () => {
  const bar = fakeBar('#/post/cnt_1');
  assert.deepEqual(bar.marked(), ['videos']);
  bar.win.location.hash = '#/review/cnt_1'; bar.win.listeners.forEach((fn) => fn());
  assert.deepEqual(bar.marked(), ['videos']);
  bar.win.location.hash = '#/settings'; bar.win.listeners.forEach((fn) => fn());
  assert.deepEqual(bar.marked(), ['settings']);
  bar.win.location.hash = '#/results'; bar.win.listeners.forEach((fn) => fn());
  assert.deepEqual(bar.marked(), ['results']);
  assert.deepEqual(fakeBar('').marked(), ['home']);
});

test('setSearch empties the box and never writes over the same text (his cursor stays)', () => {
  let writes = 0;
  let value = 'gemini';
  const box = { addEventListener() {}, get value() { return value; }, set value(v) { writes += 1; value = v; } };
  const el = { innerHTML: '', querySelector: (q) => (q === '#search' ? box : { innerHTML: '' }) };
  const bar = mountTopBar(el, { doc: { addEventListener() {} }, win: null });
  bar.setSearch('gemini');
  assert.equal(writes, 0);
  bar.setSearch('');
  assert.equal(value, '');
});
