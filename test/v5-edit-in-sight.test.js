// A panel that he opens beside his words in a low window comes whole into sight (features/edit/in-sight.js bringWhole), on a stand-in window: when the page moves,
// how far, and what ends it. The real thing, with a real mouse: test/v5-low-window-browser.test.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import { bringWhole } from '../public/v5/features/edit/in-sight.js';

/** A window of 580 px with a panel `at` px under its top and `high` px high, on a page that can be scrolled `room` px. */
function stage({ at = 220, high = 548, room = 400, low = true, calm = false } = {}) {
  const w = { scrollY: 0, innerHeight: 580, frames: [], moves: [], grown: null, watching: false, on: {} };
  const win = {
    get scrollY() { return w.scrollY; },
    innerHeight: w.innerHeight,
    matchMedia: (query) => ({ matches: query.includes('reduced-motion') ? calm : low }),
    scrollBy: ({ top, behavior }) => { w.moves.push([top, behavior]); w.scrollY = Math.min(room, w.scrollY + top); },
    requestAnimationFrame: (fn) => w.frames.push(fn),
    cancelAnimationFrame: () => { w.frames = []; },
    ResizeObserver: class { constructor(fn) { w.grown = fn; } observe() { w.watching = true; } disconnect() { w.watching = false; } },
    addEventListener: (type, fn, { signal }) => { (w.on[type] ??= []).push(fn); signal.addEventListener('abort', () => { w.on[type] = w.on[type].filter((f) => f !== fn); }); },
  };
  const box = { get offsetHeight() { return high; }, getBoundingClientRect: () => ({ top: at - w.scrollY, bottom: at - w.scrollY + high }) };
  return {
    w, win, box,
    look: () => { if (w.watching) w.grown(); }, // a box that is watched is looked at once at the start
    grow: (to) => { high = to; if (w.watching) w.grown(); },
    frame: () => w.frames.splice(0).forEach((fn) => fn()),
    run: () => { for (let i = 0; w.frames.length && i < 200; i += 1) w.frames.splice(0).forEach((fn) => fn()); },
    fire: (type, ev = {}) => { const got = { type, ...ev, stopped: false, prevented: false, preventDefault() { got.prevented = true; }, stopImmediatePropagation() { got.stopped = true; } }; for (const fn of [...w.on[type] ?? []]) fn(got); return got; },
  };
}
const open = (options) => { const s = stage(options); bringWhole(s.box, s.win); s.look(); return s; };

test('a panel that is cut in a low window comes to its place, 14 px under the top, in small steps', () => {
  const s = open();
  assert.ok(s.w.scrollY > 0 && s.w.scrollY < 206, 'it slides');
  s.run();
  assert.equal(s.w.scrollY, 206);
  assert.ok(s.w.moves.length > 5 && s.w.moves.every(([, how]) => how === 'instant'));
});

test('with less movement it is one step', () => {
  const s = open({ calm: true });
  s.run();
  assert.deepEqual(s.w.moves, [[206, 'instant']]);
});

test('nothing moves for a panel that fits, one that stands at its place, a higher or a narrower window, and a page without one', () => {
  for (const options of [{ high: 300 }, { at: 14 }, { low: false }]) {
    const s = open(options);
    s.run();
    assert.deepEqual(s.w.moves, [], JSON.stringify(options));
  }
  assert.doesNotThrow(() => bringWhole(null, stage().win));
  assert.doesNotThrow(() => bringWhole(stage().box, {}), 'a page without matchMedia (the stand-ins of the route tests)');
});

test('a list that comes later is looked at too, until he does something himself', () => {
  const s = open({ high: 200 });
  assert.equal(s.w.scrollY, 0);
  s.grow(548);
  s.run();
  assert.equal(s.w.scrollY, 206, 'it grew before he did anything');
  for (const his of ['pointerdown', 'keydown', 'wheel']) {
    const later = open({ high: 200 });
    later.fire(his);
    later.grow(548);
    later.run();
    assert.equal(later.w.scrollY, 0, his);
  }
});

test('he moves the page with its scroll bar, which sends no press: a list that comes later leaves it where he put it', () => {
  const s = open();
  s.run();
  s.w.scrollY = 40;
  s.grow(560);
  s.run();
  assert.equal(s.w.scrollY, 40, 'after the panel had come to its place');
  const still = open({ high: 200 });
  still.w.scrollY = 100;
  still.grow(548);
  still.run();
  assert.equal(still.w.scrollY, 100, 'and when nothing had moved before');
});

test('a press or the wheel stops the page where it is; a key does not, for it lands where the focus is', () => {
  for (const his of ['pointerdown', 'wheel']) {
    const s = open();
    s.frame();
    const at = s.w.scrollY;
    s.fire(his);
    s.run();
    assert.equal(s.w.scrollY, at, his);
  }
  const s = open();
  s.fire('keydown');
  s.run();
  assert.equal(s.w.scrollY, 206);
});

test('the page ends: it does not go round for ever; the panel is closed on the way: it stops', () => {
  const short = open({ room: 90 });
  short.run();
  assert.equal(short.w.scrollY, 90);
  assert.equal(short.w.frames.length, 0);
  const closed = open();
  const at = closed.w.scrollY;
  closed.fire('keydown');
  closed.grow(0);
  closed.run();
  assert.equal(closed.w.scrollY, at);
});

test('the second press of a double press does nothing; his next own press ends the watch', () => {
  const s = open();
  s.run();
  assert.deepEqual([s.fire('mousedown', { detail: 2 }).prevented, s.fire('click', { detail: 2 }).stopped, s.fire('click', { detail: 3 }).stopped], [true, true, true]);
  assert.deepEqual([s.fire('mousedown', { detail: 1 }).prevented, s.fire('click', { detail: 1 }).stopped], [false, false]);
  assert.equal(s.fire('click', { detail: 2 }).stopped, false, 'a double press of his later is his own');
});

test('a double press: the page stands still under it, then goes on until the panel is whole', () => {
  const s = open();
  s.frame();
  const at = s.w.scrollY;
  s.fire('pointerdown');
  s.fire('mousedown', { detail: 2 });
  s.look();
  s.run();
  assert.equal(s.w.scrollY, at, 'while the button is down');
  s.fire('click', { detail: 2 });
  s.look();
  s.run();
  assert.equal(s.w.scrollY, 206);
});
