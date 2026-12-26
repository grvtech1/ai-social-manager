// Dragging a print to another place ("Change the slides"; browser only). A mouse or a pen lifts it by moving; a finger holds it first, so a swipe still scrolls
// the row. While it is up nothing is drawn again (held()): the print follows the pointer, an ink line shows where it would lie, and the one line under the row
// says which rule stands against a place. Letting go hands ONE move to the flow; Escape, or a pointer the browser takes away, puts it back.
import { dropPlace } from './arrange.model.js';
import { slideBack } from './arrange.paint.js';

const FAR = 6; // px a mouse moves before a press becomes a drag
const HOLD_MS = 320;
const EDGE = 48; // px from the end of the row where it scrolls by itself
const STEP = 9;

/** flow = arrange.flow.js. onEnd() = the page may be drawn again. Returns { held(), dropped() }: dropped() is true for the click that only ends a drag. */
export function wireDrag({ view, flow, win = window, signal, onEnd = () => {} }) {
  let d = null; // the press: { el, id, from, to, x0, y0, x, touch, lifted, refused, ... }
  let ended = false;
  const row = () => view.querySelector('#pic-row-prints');
  const prints = () => [...view.querySelectorAll('[data-pr]')];
  const say = (text) => { const line = view.querySelector('#pic-arr-say'); if (line && line.textContent !== text) { line.textContent = text; line.classList.toggle('is-no', Boolean(text)); } };
  const unmark = () => { for (const el of view.querySelectorAll('.is-before, .is-after')) el.classList.remove('is-before', 'is-after'); };

  /** The press is over: its timers and marks are gone. The print itself stays where it was let go until the page is drawn (drop) or it goes back (cancel). */
  function finish() {
    if (!d) return null;
    const was = d;
    d = null;
    win.clearTimeout(was.timer);
    win.cancelAnimationFrame(was.frame);
    unmark();
    row()?.classList.remove('is-dragging', 'is-no');
    return was;
  }

  function putDown(was) {
    was.el.classList.remove('is-up');
    if (was.el.hasAttribute('style')) slideBack(was.el, win);
  }

  function lift() {
    const list = row();
    if (!d || !list) return;
    const { from } = d;
    if (d.el.classList.contains('is-fixed')) { d.refused = true; flow.refuse(flow.problem(from, from + 1) || flow.problem(from, from - 1)); return; }
    d.lifted = true;
    d.scroll = list.scrollLeft;
    d.middles = prints().map((el) => { const r = el.getBoundingClientRect(); return r.left + r.width / 2; });
    d.el.classList.add('is-up');
    list.classList.add('is-dragging');
    try { d.el.setPointerCapture(d.id); } catch { /* the pointer is gone already: the next event ends the drag */ }
    track();
  }

  function track() {
    const list = row();
    const shift = d.x - d.x0 + list.scrollLeft - d.scroll;
    d.el.style.translate = `${shift}px -8px`;
    d.to = dropPlace(d.middles, d.from, d.middles[d.from] + shift);
    const why = flow.problem(d.from, d.to);
    unmark();
    list.classList.toggle('is-no', Boolean(why));
    if (!why && d.to !== d.from) prints()[d.to]?.classList.add(d.to < d.from ? 'is-before' : 'is-after');
    say(why);
    const box = list.getBoundingClientRect();
    const way = d.x < box.left + EDGE ? -1 : d.x > box.right - EDGE ? 1 : 0;
    win.cancelAnimationFrame(d.frame);
    if (way) d.frame = win.requestAnimationFrame(() => { if (!d?.lifted) return; const at = list.scrollLeft; list.scrollLeft += way * STEP; if (list.scrollLeft !== at) track(); });
  }

  function drop() {
    const was = finish();
    if (!was?.lifted && !was?.refused) return;
    ended = true;
    win.setTimeout(() => { ended = false; }, 0); // the click of this press comes right now, or never
    if (was.refused) return;
    if (was.to === was.from) say(''); else flow.move(was.from, was.to);
    putDown(was);
    onEnd();
  }

  function cancel() {
    const was = finish();
    if (!was?.lifted) return;
    say('');
    putDown(was);
    onEnd();
  }

  view.addEventListener('pointerdown', (ev) => {
    const el = ev.target.closest?.('[data-pr]');
    if (!el || d || !ev.isPrimary || ev.button !== 0) return;
    const from = Number(el.dataset.pr);
    d = { el, id: ev.pointerId, from, to: from, x0: ev.clientX, y0: ev.clientY, x: ev.clientX, touch: ev.pointerType === 'touch', lifted: false, refused: false, timer: 0, frame: 0 };
    if (d.touch) d.timer = win.setTimeout(lift, HOLD_MS);
  }, { signal });

  view.addEventListener('pointermove', (ev) => {
    if (!d || ev.pointerId !== d.id || d.refused) return;
    d.x = ev.clientX;
    if (d.lifted) { track(); return; }
    if (Math.hypot(ev.clientX - d.x0, ev.clientY - d.y0) <= FAR) return;
    if (d.touch) finish(); else lift(); // a finger that moves before it held long enough scrolls the row
  }, { signal });

  view.addEventListener('pointerup', (ev) => { if (d && ev.pointerId === d.id) drop(); }, { signal });
  view.addEventListener('pointercancel', (ev) => { if (d && ev.pointerId === d.id) cancel(); }, { signal });
  view.addEventListener('touchmove', (ev) => { if (d?.lifted && ev.cancelable) ev.preventDefault(); }, { passive: false, signal });
  view.addEventListener('contextmenu', (ev) => { if (d?.touch && ev.target.closest?.('[data-pr]')) ev.preventDefault(); }, { signal }); // a long hold is a drag here
  win.addEventListener('keydown', (ev) => { if (ev.key === 'Escape' && d?.lifted) { ev.preventDefault(); cancel(); } }, { signal });
  signal.addEventListener('abort', finish, { once: true });

  return Object.freeze({ held: () => Boolean(d?.lifted), dropped: () => ended });
}
