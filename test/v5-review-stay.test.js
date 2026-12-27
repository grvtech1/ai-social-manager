// UI3 step 5b: Review says what it is doing while it loads (D7), and the video stays in view while he ticks the checks (F15).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { loadingPage } from '../public/v5/features/review/loading.view.js';
import { mountDock, PHONE } from '../public/v5/features/review/dock.js';
import { LOADING } from '../public/v5/strings/en.loading.js';

const css = fs.readFileSync(new URL('../public/v5/css/review.css', import.meta.url), 'utf8');

test('while the video loads the page says so, has the way back, and shows no check, button or picture that looks real', () => {
  const m = String(loadingPage());
  assert.match(m, new RegExp(`role="status">${LOADING.review}`));
  assert.match(m, /href="#\/videos"/);
  assert.match(m, /class="rv-grid" aria-hidden="true"/, 'the grey places are not read out');
  assert.doesNotMatch(m, /<button|<input|<video|<img|\d+ passed/);
});

test('opening Review draws the loading page at once; the answer comes later', async () => {
  const before = { fetch: globalThis.fetch, document: globalThis.document };
  globalThis.document = { querySelector: () => null };
  globalThis.fetch = () => new Promise(() => {}); // the server has not answered yet
  try {
    const { mount } = await import('../public/v5/features/review/review.route.js');
    const view = { innerHTML: '', addEventListener() {}, removeAttribute() {}, querySelector: () => null, contains: () => false };
    const leave = mount(view, { rest: ['cnt_1'] });
    assert.ok(view.innerHTML.includes(LOADING.review));
    leave();
  } finally { Object.assign(globalThis, before); }
});

// ---- the strip on a phone ----
function page({ phone = true, bottom = 400, hidden = false } = {}) {
  const classes = new Set();
  const at = { bottom };
  const log = { off: 0 };
  const media = { matches: phone, addEventListener: (_, fn) => { log.turn = fn; }, removeEventListener: () => { log.off += 1; } };
  const video = { hidden };
  const box = {
    style: { minHeight: '' }, offsetHeight: 620, querySelector: () => video, getBoundingClientRect: () => at,
    classList: { contains: (c) => classes.has(c), toggle: (c, on) => (on ? classes.add(c) : classes.delete(c)) },
  };
  class IntersectionObserver { constructor(fn) { log.fire = fn; } observe(el) { log.seen = el; } disconnect() { log.off += 1; } }
  return { box, at, media, log, docked: () => classes.has('is-docked'), win: { IntersectionObserver, matchMedia: (q) => { log.query = q; return media; } } };
}

test('phone: big at first, a strip once it has scrolled away, big again on the way back; its place keeps its height', () => {
  const p = page();
  mountDock(p.box, p.win);
  assert.equal(p.log.query, PHONE);
  p.log.fire();
  assert.equal(p.docked(), false);
  p.at.bottom = -5;
  p.log.fire();
  assert.equal(p.docked(), true);
  assert.equal(p.box.style.minHeight, '620px', 'the checks do not jump');
  p.at.bottom = 200; // enough of it is back to be of use (under that it stays a strip)
  p.log.fire();
  assert.equal(p.docked(), false);
  assert.equal(p.box.style.minHeight, '');
});

test('a wide screen never gets the strip, a missing file is never put in it, and turning the phone undoes it', () => {
  for (const over of [{ phone: false }, { hidden: true }]) {
    const p = page({ bottom: -5, ...over });
    mountDock(p.box, p.win);
    p.log.fire();
    assert.equal(p.docked(), false);
  }
  const p = page({ bottom: -5 });
  mountDock(p.box, p.win);
  p.log.fire();
  assert.equal(p.docked(), true);
  p.media.matches = false;
  p.log.turn();
  assert.equal(p.docked(), false);
});

test('leaving stops the watching; a page with no video (or an old browser) has nothing to watch', () => {
  const p = page();
  mountDock(p.box, p.win).cleanup();
  assert.equal(p.log.off, 2);
  mountDock(null, p.win).cleanup();
  mountDock(p.box, {}).cleanup();
});

test('the stylesheet: the video column stays in sight on a wide screen with no scroll of its own, a fixed strip on a phone, room above a focused check', () => {
  assert.match(css, /@media \(min-width: 761px\) \{\s*\.rv-left \{[^}]*position: sticky;/);
  assert.doesNotMatch(css, /\.rv-left \{[^}]*(max-height|overflow)/, 'its own scroll cut the card under the video');
  assert.match(css, /\.is-docked \.rv-video \{[^}]*position: fixed;/);
  assert.match(css, /scroll-margin-top/);
});

test('"Play from" never scrolls away from the check he is at: the video is already in view', () => {
  const route = fs.readFileSync(new URL('../public/v5/features/review/review.route.js', import.meta.url), 'utf8');
  assert.match(route, /video\.scrollIntoView\(\{ block: 'nearest' \}\)/);
});
