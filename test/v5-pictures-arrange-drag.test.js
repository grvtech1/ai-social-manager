// Dragging a print ("Change the slides") on a hand-made page: when a press becomes a drag, what a finger has to do first, that a drag is ONE move (or none), and
// that nothing of it is left. The real browser run is test/v5-pictures-arrange-browser.test.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import { wireDrag } from '../public/v5/features/pictures/arrange.drag.js';

const WIDE = 100; // every print is 100 px wide and stands 100 px after the one before
const classes = (...names) => { const set = new Set(names); return { has: (n) => set.has(n), add: (...n) => n.forEach((x) => set.add(x)), remove: (...n) => n.forEach((x) => set.delete(x)), contains: (n) => set.has(n), toggle: (n, on) => { if (on) set.add(n); else set.delete(n); }, all: () => [...set] }; };

/** Six prints in a row; the first and the last are taped. The page's clock is `c.run(ms)`. */
function desk({ fixed = [0, 5], problem = (from, to) => (to <= 0 ? 'first stays' : to >= 5 ? 'last stays' : '') } = {}) {
  const log = [];
  const waits = [];
  const row = { scrollLeft: 0, classList: classes(), getBoundingClientRect: () => ({ left: 0, right: 2000 }) };
  const line = { textContent: '', classList: classes() };
  const prints = Array.from({ length: 6 }, (_, i) => {
    const el = { dataset: { pr: String(i) }, classList: classes(...(fixed.includes(i) ? ['is-fixed'] : [])), style: {}, animated: 0, getBoundingClientRect: () => ({ left: i * WIDE, width: WIDE }), setPointerCapture: () => {}, animate: () => { el.animated += 1; }, hasAttribute: () => Boolean(el.style.translate), removeAttribute: () => { el.style = {}; } };
    el.closest = (sel) => (sel === '[data-pr]' ? el : null);
    return el;
  });
  const on = [];
  const listen = { addEventListener: (type, fn) => on.push([type, fn]) };
  const view = { ...listen, querySelector: (s) => (s === '#pic-row-prints' ? row : s === '#pic-arr-say' ? line : null), querySelectorAll: (s) => (s === '[data-pr]' ? prints : prints.filter((p) => p.classList.has('is-before') || p.classList.has('is-after'))) };
  const win = { ...listen, setTimeout: (fn, ms) => { waits.push({ fn, ms }); return waits.length; }, clearTimeout: (h) => { if (waits[h - 1]) waits[h - 1].fn = null; }, requestAnimationFrame: () => 0, cancelAnimationFrame: () => {}, matchMedia: () => ({ matches: false }) };
  const flow = { problem, move: (...a) => log.push(['move', ...a]), refuse: (why) => log.push(['refuse', why]) };
  const drag = wireDrag({ view, flow, win, signal: new AbortController().signal, onEnd: () => log.push(['end']) });
  const fire = (type, ev = {}) => { for (const [t, fn] of on) if (t === type) fn({ isPrimary: true, button: 0, pointerId: 1, pointerType: 'mouse', clientY: 50, preventDefault: () => log.push(['stopped', type]), cancelable: true, ...ev }); };
  const run = (ms) => { for (const w of waits) if (w.fn && w.ms <= ms) { const { fn } = w; w.fn = null; fn(); } };
  const marks = () => prints.flatMap((p, i) => ['is-before', 'is-after'].filter((c) => p.classList.has(c)).map((c) => `${i} ${c}`));
  return { log, prints, row, line, drag, fire, run, marks, down: (i, over = {}) => fire('pointerdown', { target: prints[i], clientX: i * WIDE + 50, ...over }), to: (x, over = {}) => fire('pointermove', { clientX: x, ...over }), up: (over = {}) => fire('pointerup', over) };
}

test('a press that does not move is a press: no drag, and the click counts', () => {
  const d = desk();
  d.down(2); d.to(253); d.up();
  assert.deepEqual(d.log, []);
  assert.equal(d.drag.dropped(), false);
  assert.deepEqual(d.prints[2].style, {});
});

test('the mouse lifts a print by moving; an ink line shows the place; letting go is ONE move, and its click picks nothing', () => {
  const d = desk();
  d.down(3); d.to(262);
  assert.equal(d.drag.held(), true, 'the page waits with drawing');
  assert.ok(d.prints[3].classList.has('is-up'));
  assert.deepEqual(d.marks(), [], 'over its own place there is no line');
  d.to(140);
  assert.deepEqual(d.marks(), ['1 is-before']);
  assert.match(d.prints[3].style.translate, /^-210px/);
  d.up();
  assert.deepEqual(d.log, [['move', 3, 1], ['end']]);
  assert.equal(d.drag.dropped(), true);
  d.run(0);
  assert.equal(d.drag.dropped(), false, 'the next click counts again');
  assert.deepEqual([d.drag.held(), d.marks(), d.prints[3].classList.all(), d.prints[3].style], [false, [], [], {}]);
});

test('a later place: the line stands after the print it will follow', () => {
  const d = desk();
  d.down(1); d.to(360);
  assert.deepEqual(d.marks(), ['3 is-after']);
  d.up();
  assert.deepEqual(d.log[0], ['move', 1, 3]);
});

test('over a place the app does not allow the rule is said and no line is drawn; letting go there asks the flow, which refuses', () => {
  const d = desk();
  d.down(2); d.to(-90);
  assert.equal(d.line.textContent, 'first stays');
  assert.deepEqual(d.marks(), []);
  assert.ok(d.row.classList.has('is-no'));
  d.to(255);
  assert.equal(d.line.textContent, '', 'back over its own place nothing is wrong');
  d.to(-90); d.up();
  assert.deepEqual(d.log[0], ['move', 2, 0]);
  assert.equal(d.prints[2].animated, 1, 'and it goes back to its place');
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
    assert.deepEqual([d.drag.held(), d.marks(), d.prints[3].style], [false, [], {}]);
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

test('a second finger, a right click and another pointer do nothing', () => {
  const d = desk();
  d.down(2, { button: 2 }); d.to(400);
  d.down(2, { isPrimary: false }); d.to(400);
  assert.equal(d.drag.held(), false);
  d.down(3); d.to(140); d.to(900, { pointerId: 2 }); d.up({ pointerId: 2 });
  assert.equal(d.drag.held(), true);
  assert.deepEqual(d.marks(), ['1 is-before']);
});
