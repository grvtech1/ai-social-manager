// App v5: a question opens without throwing the page. A plain focus() scrolls the control to the middle of the screen, which puts whatever
// was below (the link to the older screens, a switch) under a second press.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { focusInPlace } from '../public/v5/core/focus-in-place.js';

/** A control whose question box lies at top..bottom on a screen; records the focus calls and how far the page was moved. */
function control({ top = 0, bottom = 0, screen = 844, bar = 0, boxed = true } = {}) {
  const calls = { focus: [], scroll: [] };
  const win = { innerHeight: screen, scrollBy: (o) => calls.scroll.push(o) };
  const doc = { defaultView: win, getElementById: (id) => (id === 'set-bar' && bar ? { offsetHeight: bar } : null) };
  const box = { getBoundingClientRect: () => ({ top, bottom }) };
  const asks = (sel) => ['.confirm', '.pa-step', '[role="alertdialog"]'].every((mark) => sel.includes(mark));
  const el = { ownerDocument: doc, closest: (sel) => (boxed && asks(sel) ? box : null), focus: (...args) => calls.focus.push(args) };
  return { el, calls };
}
const by = (top) => [{ top, behavior: 'instant' }];

test('a question already on the screen: the focus does not scroll and the page does not move', () => {
  const { el, calls } = control({ top: 100, bottom: 300 });
  focusInPlace(el);
  assert.deepEqual(calls.focus, [[{ preventScroll: true }]]);
  assert.deepEqual(calls.scroll, []);
});

test('a question that ends below the screen is brought up by exactly the part that is hidden, never more', () => {
  const { el, calls } = control({ top: 700, bottom: 1000 });
  focusInPlace(el);
  assert.deepEqual(calls.scroll, by(156)); // a press near the bottom (y 804) then finds y 960 of the old page: still inside the box
});

test('a question taller than the screen shows its top; one above the screen comes down to its top', () => {
  const tall = control({ top: 200, bottom: 1500 });
  focusInPlace(tall.el);
  assert.deepEqual(tall.calls.scroll, by(200));
  const above = control({ top: -50, bottom: 100 });
  focusInPlace(above.el);
  assert.deepEqual(above.calls.scroll, by(-50));
});

test('the Save bar that sticks to the bottom of Settings does not cover the question', () => {
  const { el, calls } = control({ top: 500, bottom: 1000, bar: 100 });
  focusInPlace(el);
  assert.deepEqual(calls.scroll, by(256));
});

test('outside a question it is a plain focus, and no control is no error', () => {
  const { el, calls } = control({ boxed: false });
  focusInPlace(el);
  assert.deepEqual(calls.focus, [[]]);
  assert.deepEqual(calls.scroll, []);
  focusInPlace(null);
  focusInPlace(undefined);
});

test('every screen that asks a question focuses it in place (a source pin: several of these routes are browser-only)', () => {
  const FILES = ['settings/safety.page', 'settings/ops.page', 'settings/accounts.page', 'settings/keys.page', 'settings/personal.page', 'settings/series.page',
    'post/post.route', 'post/after-post.wire', 'post/decide.wire', 'approve/approve.slot', 'script/script.route', 'make/make.actions', 'edit/edit.route'];
  const missing = FILES.filter((file) => {
    const source = fs.readFileSync(new URL(`../public/v5/features/${file}.js`, import.meta.url), 'utf8');
    return !/import \{ focusInPlace \} from '\.\.\/\.\.\/core\/focus-in-place\.js';/.test(source) || !/focusInPlace\((?!\))/.test(source.replace(/^import .*$/gm, ''));
  });
  assert.deepEqual(missing, []);
});
