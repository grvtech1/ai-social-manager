// Dragging a print ("Change the slides") on a hand-made page: when a press becomes a drag, what a finger has to do first, that a drag is ONE move (or none), and
// that nothing of it is left. The real browser run is test/v5-pictures-arrange-browser.test.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import { wireDrag } from '../public/v5/features/pictures/arrange.drag.js';
import { fmt } from '../public/v5/strings/en.js';
import { MAKE } from '../public/v5/strings/en.pictures-make.js';

const WIDE = 100; // every print is 100 px wide and stands 100 px after the one before
const inHand = (i) => fmt(MAKE.slides.hold, { n: i + 1 });
const classes = (...names) => { const set = new Set(names); return { has: (n) => set.has(n), add: (...n) => n.forEach((x) => set.add(x)), remove: (...n) => n.forEach((x) => set.delete(x)), contains: (n) => set.has(n), toggle: (n, on) => { if (on) set.add(n); else set.delete(n); }, all: () => [...set] }; };

/** Six prints in a row; the first and the last are taped. `run(ms)` is the page's clock, `tick()` its next frame, `room()` the prints that moved over. */
function desk({ fixed = [0, 5], right = 2000, problem = (from, to) => (to <= 0 ? 'first stays' : to >= 5 ? 'last stays' : '') } = {}) {
  const log = [];
  const waits = [];
  let frame = null;
  const row = { scrollLeft: 0, classList: classes(), getBoundingClientRect: () => ({ left: 0, right }) };
  const line = { textContent: '', classList: classes() };
  const prints = Array.from({ length: 6 }, (_, i) => {
    const el = { dataset: { pr: String(i) }, classList: classes(...(fixed.includes(i) ? ['is-fixed'] : [])), style: {}, animated: 0, getBoundingClientRect: () => ({ left: i * WIDE, width: WIDE }), setPointerCapture: () => {}, animate: () => { el.animated += 1; }, hasAttribute: () => 'translate' in el.style, removeAttribute: () => { el.style = {}; } };
    el.closest = (sel) => (sel === '[data-pr]' ? el : null);
    return el;
  });
  const on = [];
  const listen = { addEventListener: (type, fn) => on.push([type, fn]) };
  const view = { ...listen, querySelector: (s) => (s === '#pic-row-prints' ? row : s === '#pic-arr-say' ? line : null), querySelectorAll: () => prints };
  const win = { ...listen, setTimeout: (fn, ms) => { waits.push({ fn, ms }); return waits.length; }, clearTimeout: (h) => { if (waits[h - 1]) waits[h - 1].fn = null; }, requestAnimationFrame: (fn) => { frame = fn; return 1; }, cancelAnimationFrame: () => { frame = null; }, matchMedia: () => ({ matches: false }) };
  const flow = { problem, state: () => ({ say: '', bad: false }), pick: (i) => log.push(['pick', i]), move: (...a) => log.push(['move', ...a]), refuse: (why) => log.push(['refuse', why]) };
  const drag = wireDrag({ view, flow, win, signal: new AbortController().signal, onEnd: () => log.push(['end']) });
  const fire = (type, ev = {}) => { for (const [t, fn] of on) if (t === type) fn({ isPrimary: true, button: 0, buttons: 1, pointerId: 1, pointerType: 'mouse', clientY: 50, preventDefault: () => log.push(['stopped', type]), cancelable: true, ...ev }); };
  const run = (ms) => { for (const w of waits) if (w.fn && w.ms <= ms) { const { fn } = w; w.fn = null; fn(); } };
  const tick = () => { const fn = frame; frame = null; fn?.(); };
  const room = () => Object.fromEntries(prints.flatMap((p, i) => (p.style.translate && !p.classList.has('is-up') ? [[i, p.style.translate]] : [])));
  const clean = () => prints.every((p) => !('translate' in p.style) && !p.classList.has('is-up'));
  return { log, prints, row, line, drag, fire, run, tick, room, clean, down: (i, over = {}) => fire('pointerdown', { target: prints[i], clientX: i * WIDE + 50, ...over }), to: (x, over = {}) => fire('pointermove', { clientX: x, ...over }), up: (over = {}) => fire('pointerup', over) };
}

test('a press that does not move is a press: no drag, and the click counts', () => {
  const d = desk();
  d.down(2); d.to(253); d.up();
  assert.deepEqual(d.log, []);
  assert.equal(d.drag.dropped(), false);
  assert.deepEqual(d.prints[2].style, {});
});

test('the mouse lifts a print by moving; the others make room where it would lie; letting go is ONE move, and its click picks nothing', () => {
  const d = desk();
  d.down(3); d.to(262);
  assert.equal(d.drag.held(), true, 'the page waits with drawing');
  assert.ok(d.prints[3].classList.has('is-up'));
  assert.equal(d.line.textContent, inHand(3), 'he reads what to do next');
  assert.equal(d.line.classList.has('is-no'), false);
  assert.deepEqual(d.room(), {}, 'over its own place nothing moves');
  d.to(140);
  assert.deepEqual(d.room(), { 1: '100px', 2: '100px' }, 'the gap is its new place');
  assert.match(d.prints[3].style.translate, /^-210px/);
  d.up();
  assert.deepEqual(d.log, [['move', 3, 1], ['end']]);
  assert.equal(d.drag.dropped(), true);
  d.run(0);
  assert.equal(d.drag.dropped(), false, 'the next click counts again');
  assert.deepEqual([d.drag.held(), d.clean(), d.line.textContent], [false, true, '']);
});

test('a later place: the prints between come one place nearer, and go back when he goes back', () => {
  const d = desk();
  d.down(1); d.to(360);
  assert.deepEqual(d.room(), { 2: '-100px', 3: '-100px' });
  d.to(262);
  assert.deepEqual(d.room(), { 2: '-100px' });
  d.to(360); d.up();
  assert.deepEqual(d.log[0], ['move', 1, 3]);
});

test('over a place the app does not allow the rule is said and nothing makes room; letting go there asks the flow, which refuses', () => {
  const d = desk();
  d.down(2); d.to(-90);
  assert.equal(d.line.textContent, 'first stays');
  assert.ok(d.line.classList.has('is-no'));
  assert.deepEqual(d.room(), {});
  assert.ok(d.row.classList.has('is-no'));
  d.to(255);
  assert.equal(d.line.textContent, inHand(2), 'back over its own place nothing is wrong');
  assert.equal(d.line.classList.has('is-no'), false);
  d.to(-90); d.up();
  assert.deepEqual(d.log[0], ['move', 2, 0]);
  assert.equal(d.prints[2].animated, 1, 'and it goes back to its place');
});

test('let go over its own place: nothing moves, and it is the picked one, as after a press', () => {
  const d = desk();
  d.down(2); d.to(140); d.to(262); d.up();
  assert.deepEqual(d.log, [['pick', 2], ['end']]);
  assert.deepEqual([d.clean(), d.line.textContent], [true, '']);
});

test('near the end of the row it scrolls by itself, but a print that lies there already waits until he pulls it outwards', () => {
  const d = desk({ right: 400 });
  d.down(3, { clientX: 390 }); d.to(383); d.tick();
  assert.equal(d.drag.held(), true);
  assert.equal(d.row.scrollLeft, 0, 'lifted right at the end: the row stands still');
  d.to(398); d.tick();
  assert.ok(d.row.scrollLeft > 0, 'pulled outwards: it scrolls');
  const at = d.row.scrollLeft;
  d.tick();
  assert.ok(d.row.scrollLeft > at, 'as long as he holds it there');
  d.to(200); d.tick();
  const still = d.row.scrollLeft;
  d.tick();
  assert.equal(d.row.scrollLeft, still);
  d.to(20); d.tick();
  assert.ok(d.row.scrollLeft < still, 'and back at the other end');
  d.up(); d.tick();
  assert.equal(d.drag.held(), false);
});

test('a taped print cannot be lifted: the reason is said once, and the click of that press picks nothing over it', () => {
  const d = desk();
  d.down(0); d.to(90); d.to(180); d.to(260);
  assert.deepEqual(d.log, [['refuse', 'first stays']]);
  assert.equal(d.drag.held(), false);
  d.up();
  assert.equal(d.drag.dropped(), true);
  assert.equal(d.log.length, 1);
});

test('Escape, and a pointer the browser takes away, put the print back: nothing moves', () => {
  for (const end of [(d) => d.fire('keydown', { key: 'Escape' }), (d) => d.fire('pointercancel')]) {
    const d = desk();
    d.down(3); d.to(140);
    end(d);
    assert.equal(d.log.filter(([n]) => n === 'move').length, 0);
    assert.deepEqual([d.drag.held(), d.clean(), d.line.textContent], [false, true, '']);
    assert.deepEqual(d.prints.map((p) => p.animated), [0, 1, 1, 1, 0, 0], 'the print and the two that made room slide back');
    d.up();
    assert.equal(d.log.filter(([n]) => n === 'move').length, 0);
  }
});

test('a finger holds first: a swipe before that scrolls the row; after it the page does not scroll and the hold opens no menu', () => {
  const finger = { pointerType: 'touch' };
  const swipe = desk();
  swipe.down(2, finger); swipe.to(200, finger);
  swipe.run(1000);
  assert.equal(swipe.drag.held(), false);
  swipe.up(finger);
  assert.deepEqual(swipe.log, []);

  const hold = desk();
  hold.down(2, finger); hold.to(252, finger);
  hold.fire('touchmove');
  assert.deepEqual(hold.log, [], 'before it is lifted the browser may scroll');
  hold.run(320);
  assert.equal(hold.drag.held(), true);
  hold.fire('contextmenu', { target: hold.prints[2] });
  hold.fire('touchmove');
  hold.to(360, finger); hold.up(finger);
  assert.deepEqual(hold.log, [['stopped', 'contextmenu'], ['stopped', 'touchmove'], ['move', 2, 3], ['end']]);
});

test('a finger that holds a taped print hears the reason; the page neither scrolls nor goes back a page under it', () => {
  const d = desk();
  const finger = { pointerType: 'touch' };
  d.down(0, finger); d.run(320); d.to(90, finger);
  d.fire('touchmove');
  assert.deepEqual(d.log, [['refuse', 'first stays'], ['stopped', 'touchmove']]);
});

test('a press that was let go outside the page leaves nothing behind: the next one counts', () => {
  const d = desk();
  d.down(0); d.to(90);
  d.down(3); d.to(140);
  assert.equal(d.drag.held(), true, 'the taped one was let go somewhere else: this is a new press');
  const e = desk();
  e.down(3); e.to(140, { buttons: 0 });
  assert.equal(e.drag.held(), false, 'no button is down any more: nothing is lifted');
  e.down(3); e.to(140); e.to(150, { buttons: 0 });
  assert.deepEqual([e.drag.held(), e.clean()], [false, true]);
  assert.equal(e.log.filter(([n]) => n === 'move').length, 0);
});

test('a second finger, a right click and another pointer do nothing', () => {
  const d = desk();
  d.down(2, { button: 2 }); d.to(400);
  d.down(2, { isPrimary: false }); d.to(400);
  assert.equal(d.drag.held(), false);
  d.down(3); d.to(140); d.to(900, { pointerId: 2 }); d.up({ pointerId: 2 });
  assert.equal(d.drag.held(), true);
  assert.deepEqual(d.room(), { 1: '100px', 2: '100px' });
});
