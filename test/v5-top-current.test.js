// UI3 step 2 (review F20) and row 1.5: the top menu marks one of its five places on EVERY screen, and the screen list is the route table
// itself, so a new screen without a place fails here.
import test from 'node:test';
import assert from 'node:assert/strict';
import { currentPage, mountTopBar } from '../public/v5/ui/top-bar.js';
import { ROUTES } from '../public/v5/core/routes.js';

const PLACES = ['home', 'videos', 'pictures', 'results', 'settings'];

test('every screen of the route table has one of the five places, and the bar marks it', () => {
  for (const [name, route] of Object.entries(ROUTES)) {
    assert.ok(PLACES.includes(route.place), `${name} has no place in the bar`);
    assert.equal(currentPage(name), route.place, name);
  }
});

test('the screens of one video belong to Videos, picture posts to Carousel; Your files, Calendar and Ideas to Home; Comments and What the app learned to Results', () => {
  for (const name of ['script', 'make', 'edit', 'review', 'post', 'record', 'plan', 'takes', 'page', 'riso', 'how', 'recording']) assert.equal(currentPage(name), 'videos', name);
  assert.equal(currentPage('pictures'), 'pictures');
  for (const name of ['files', 'calendar', 'ideas']) assert.equal(currentPage(name), 'home', name);
  for (const name of ['comments', 'learned']) assert.equal(currentPage(name), 'results', name);
});

test('a screen whose address ends in a video id says so', () => {
  const ofVideo = Object.entries(ROUTES).filter(([, route]) => route.video).map(([name]) => name).sort();
  assert.deepEqual(ofVideo, ['captions', 'edit', 'how', 'make', 'page', 'plan', 'post', 'record', 'review', 'script', 'takes']);
});

test('currentPage: the five places mark themselves; a name that is no screen marks nothing', () => {
  assert.equal(currentPage(''), 'home');
  for (const name of PLACES) assert.equal(currentPage(name), name);
  for (const odd of ['nowhere', 'constructor', '__proto__']) assert.equal(currentPage(odd), null, odd);
});

// A bar on a fake page: links remember which one has aria-current.
function fakeBar(hash) {
  const links = Object.fromEntries(['home', 'videos', 'pictures', 'results', 'settings'].map((p) => [p, { attrs: new Map(),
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
