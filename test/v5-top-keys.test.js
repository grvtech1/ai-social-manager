// Alt 1 to 5 press the five tabs: a press on the tab itself, so whatever asks before something unsaved is left asks here too.
import test from 'node:test';
import assert from 'node:assert/strict';
import { tabForKey, mountTopBar, topBarView } from '../public/v5/ui/top-bar.js';
import { KEY_LIST } from '../public/v5/strings/en.find-all.js';

const key = (code, more = {}) => ({ code, altKey: true, ctrlKey: false, metaKey: false, shiftKey: false, repeat: false, ...more });

test('Alt 1 to 5 name the five places, and no other press does', () => {
  assert.deepEqual([1, 2, 3, 4, 5].map((n) => tabForKey(key(`Digit${n}`))), ['home', 'videos', 'pictures', 'results', 'settings']);
  for (const ev of [key('Digit6'), key('Digit0'), key('Numpad1'), key('KeyH'), key('Digit1', { altKey: false }), key('Digit1', { ctrlKey: true }),
    key('Digit1', { metaKey: true }), key('Digit1', { shiftKey: true }), key('Digit1', { repeat: true }), key('Digit1', { isComposing: true }), key('Digit1', { defaultPrevented: true })]) {
    assert.equal(tabForKey(ev), null, JSON.stringify(ev));
  }
});

test('each of the five tabs says its key, and the list of keys does too', () => {
  const bar = String(topBarView());
  for (const [n, page] of ['home', 'videos', 'pictures', 'results', 'settings'].entries()) assert.match(bar, new RegExp(`class="${page}-link" href="#/${page}" title="Alt ${n + 1}"`));
  const everywhere = KEY_LIST.find(([screen]) => screen === '')[1];
  assert.deepEqual(everywhere.find(([k]) => k === 'Alt 1, 2, 3, 4, 5'), ['Alt 1, 2, 3, 4, 5', 'Home, Videos, Carousel, Results, Settings']);
});

/** The bar on a made-up page. open = what stands over the page; shown = the tabs are on the screen. */
function fakeBar({ open = [], shown = true } = {}) {
  const pressed = [];
  const link = (page) => ({ setAttribute() {}, removeAttribute() {}, click: () => pressed.push(page), getClientRects: () => (shown ? [{}] : []) });
  const links = Object.fromEntries(['home', 'videos', 'pictures', 'results', 'settings'].map((p) => [p, link(p)]));
  const el = { innerHTML: '', querySelector: (q) => (q === '#search' ? { addEventListener() {}, focus() {} } : q === '.setup-link' ? {} : links[q.slice(1).replace('-link', '')]) };
  const heard = [];
  const doc = { addEventListener: (type, fn) => heard.push(fn), querySelectorAll: () => open };
  mountTopBar(el, { doc, win: { location: { hash: '#/home' }, addEventListener() {} } });
  return (ev) => {
    let stopped = false;
    heard.forEach((fn) => fn({ key: '', ...ev, preventDefault: () => { stopped = true; } }));
    return { pressed: [...pressed], stopped };
  };
}

test('the key presses the tab', () => {
  assert.deepEqual(fakeBar()(key('Digit3')), { pressed: ['pictures'], stopped: true });
});

test('nothing happens while a sheet or a question is open; a closed one does not count', () => {
  const shownOne = { getClientRects: () => [{}] };
  const hiddenOne = { getClientRects: () => [] };
  assert.deepEqual(fakeBar({ open: [shownOne] })(key('Digit2')), { pressed: [], stopped: true });
  assert.deepEqual(fakeBar({ open: [hiddenOne] })(key('Digit2')).pressed, ['videos']);
});

/** The bar with the slot of its number. */
function numberOf(n) {
  const slot = { innerHTML: '' };
  const el = { innerHTML: '', querySelector: (q) => (q === '#search' ? { addEventListener() {}, focus() {} } : q === '#pics-n' ? slot : null) };
  mountTopBar(el, { doc: { addEventListener() {} }, win: undefined }).setWaiting(n);
  return slot.innerHTML;
}

test('Carousel says how many picture posts wait for him, in words for a screen reader too, and nothing when none do', () => {
  assert.match(String(topBarView()), /class="pictures-link"[^>]*>Carousel<span id="pics-n"><\/span><\/a>/);
  assert.match(numberOf(15), /<b class="n" aria-hidden="true">15<\/b><span class="sr">, 15 wait for you<\/span>/);
  assert.match(numberOf(1), />, 1 waits for you</);
  assert.equal(numberOf(0), '');
});

test('nothing happens on a screen that shows no tabs (reading for the camera)', () => {
  assert.deepEqual(fakeBar({ shown: false })(key('Digit1')), { pressed: [], stopped: false });
});
