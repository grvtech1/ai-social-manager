// Dragging a print to another place ("Change the slides"; browser only). A mouse or a pen lifts it by moving; a finger holds it first, so a swipe still scrolls
// the row. While it is up nothing is drawn again (held()): the print follows the pointer, the others make room where it would lie, and the one line under the
// row says what to do, or which rule stands against a place. Letting go hands ONE move to the flow; Escape, or a pointer the browser takes away, puts it back.
import { fmt } from '../../strings/en.js';
import { MAKE } from '../../strings/en.pictures-make.js';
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
  const say = (text, bad) => { const line = view.querySelector('#pic-arr-say'); if (line && line.textContent !== text) { line.textContent = text; line.classList.toggle('is-no', bad); } };
  const sayFlow = () => { const st = flow.state(); say(st.say, st.bad); }; // the line is the flow's again, also when the page had nothing new to draw

  /** The prints between the old place and this one move over by one: the gap is where the print in his hand would lie. */
  const makeRoom = (to) => prints().forEach((el, i) => {
    if (i === d.from) return;
    const next = i > d.from && i <= to ? i - 1 : i < d.from && i >= to ? i + 1 : i;
    el.style.translate = next === i ? '' : `${d.middles[next] - d.middles[i]}px`;
  });

  /** The press is over: its timers are gone. The prints stay where they are until the page is drawn (a move) or they go back (putDown). */
  function finish() {
    if (!d) return null;
    const was = d;
    d = null;
    win.clearTimeout(was.timer);
    win.cancelAnimationFrame(was.frame);
    row()?.classList.remove('is-dragging', 'is-no');
    return was;
  }

  function putDown(was) {
    was.el.classList.remove('is-up');
    for (const el of prints()) if (el.hasAttribute('style')) slideBack(el, win);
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
    makeRoom(why ? d.from : d.to);
    list.classList.toggle('is-no', Boolean(why));
    say(why || fmt(MAKE.slides.hold, { n: d.from + 1 }), Boolean(why));
    const box = list.getBoundingClientRect();
    const way = d.x < Math.min(box.left + EDGE, d.x0 - FAR) ? -1 : d.x > Math.max(box.right - EDGE, d.x0 + FAR) ? 1 : 0; // a print that lies there already waits until he pulls outwards
    win.cancelAnimationFrame(d.frame);
    if (way) d.frame = win.requestAnimationFrame(() => { if (!d?.lifted) return; const at = list.scrollLeft; list.scrollLeft += way * STEP; if (list.scrollLeft !== at) track(); });
  }

  function drop() {
    const was = finish();
    if (!was?.lifted && !was?.refused) return;
    ended = true;
    win.setTimeout(() => { ended = false; }, 0); // the click of this press comes right now, or never
    if (was.refused) return;
    if (was.to === was.from) flow.pick(was.from); else flow.move(was.from, was.to);
    putDown(was);
    sayFlow();
    onEnd();
  }

  function cancel() {
    const was = finish();
    if (!was?.lifted) return;
    putDown(was);
    sayFlow();
    onEnd();
  }

  view.addEventListener('pointerdown', (ev) => {
    const el = ev.target.closest?.('[data-pr]');
    if (!el || d?.lifted || !ev.isPrimary || ev.button !== 0) return;
    finish(); // a press that was let go outside the page has told nobody
    const from = Number(el.dataset.pr);
    d = { el, id: ev.pointerId, from, to: from, x0: ev.clientX, y0: ev.clientY, x: ev.clientX, touch: ev.pointerType === 'touch', lifted: false, refused: false, timer: 0, frame: 0 };
    if (d.touch) d.timer = win.setTimeout(lift, HOLD_MS);
  }, { signal });

  view.addEventListener('pointermove', (ev) => {
    if (!d || ev.pointerId !== d.id) return;
    if (!d.touch && ev.buttons === 0) { if (d.lifted) cancel(); else finish(); return; } // let go where the page could not hear it
    if (d.refused) return;
    d.x = ev.clientX;
    if (d.lifted) { track(); return; }
    if (Math.hypot(ev.clientX - d.x0, ev.clientY - d.y0) <= FAR) return;
    if (d.touch) finish(); else lift(); // a finger that moves before it held long enough scrolls the row
  }, { signal });

  view.addEventListener('pointerup', (ev) => { if (d && ev.pointerId === d.id) drop(); }, { signal });
  view.addEventListener('pointercancel', (ev) => { if (d && ev.pointerId === d.id) cancel(); }, { signal });
  // once a finger has held a print its move is a drag, also of a taped one: the page does not scroll, and Chrome does not take it for "back"
  view.addEventListener('touchmove', (ev) => { if ((d?.lifted || d?.refused) && ev.cancelable) ev.preventDefault(); }, { passive: false, signal });
  view.addEventListener('contextmenu', (ev) => { if (d?.touch && ev.target.closest?.('[data-pr]')) ev.preventDefault(); }, { signal }); // a long hold is a drag here
  win.addEventListener('keydown', (ev) => { if (ev.key === 'Escape' && d?.lifted) { ev.preventDefault(); cancel(); } }, { signal });
  signal.addEventListener('abort', finish, { once: true });

  return Object.freeze({ held: () => Boolean(d?.lifted), dropped: () => ended });
}
