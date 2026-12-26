// App v5 Comments: the presses, the keys and the browser's own signals. One place, so every listener is taken off again with the screen.
import { createWriteGuard } from '../../core/write-guard.js';

const GUARDED = new Set(['main', 'undo-send', 'there', 'not-there', 'ignore', 'later']);
const REFRESH_GAP_MS = 5_000;
const TYPING = 'input, textarea, select, [contenteditable="true"]';

export function listen({ view, win, controller: c, session, narrow, paint, typed, shownId, composing }) {
  const doc = view.ownerDocument;
  const firstPress = createWriteGuard();
  let readAt = performance.now();
  const off = [];
  const on = (target, type, fn) => { target.addEventListener(type, fn); off.push(() => target.removeEventListener(type, fn)); };
  const focusSlip = () => view.querySelector('.cm-slip[aria-current="true"]')?.focus();
  const currentId = () => shownId() ?? c.look().item?.id ?? null;

  function open(id) {
    // On a phone the sheet is the next page, so the browser's Back brings the pile again. The address itself is not changed: the router
    // walks back to the address it showed when it asks him something, and must find it as it was.
    if (narrow.matches && !c.state.open) win.history.pushState({ cm: 'sheet', id }, '');
    c.select(id);
    if (!narrow.matches) return;
    win.scrollTo({ top: 0 });
    view.querySelector('#cm-sheet-h')?.focus({ preventScroll: true });
  }

  function back() {
    const id = c.state.id;
    if (win.history.state?.cm === 'sheet') win.history.back(); // popstate below closes it
    else c.closeSheet();
    view.querySelector(`[data-id="${CSS.escape(id ?? '')}"]`)?.focus();
  }

  const acts = {
    pick: (b) => open(b.dataset.id),
    cat: (b) => c.setCat(b.dataset.cat),
    'show-more': () => c.showMore(),
    retry: () => c.load(),
    look: () => c.lookNow(),
    back,
    main: (b) => c.main(b.dataset.id),
    'undo-send': (b) => c.undoSend(b.dataset.id ?? currentId()),
    undo: () => c.state.aside?.undo?.(),
    'do-not-send': (b) => c.doNotSend(b.dataset.id),
    aside: () => c.toggleAside(),
    'put-back': (b) => c.putBack(b.dataset.id),
    show: (b) => c.show(b.dataset.id),
    'close-note': (b) => c.closeNote(b.dataset.which),
    'leave-no': () => session.answerLeave(false),
    'leave-go': () => session.answerLeave(true),
    compare: (b) => c.openCompare(b.dataset.id),
    'start-compare': () => c.startCompare(),
    'pick-version': (b) => c.pickCompare(b.dataset.label),
    'close-compare': () => c.closeCompare(),
    later: (b) => c.later(b.dataset.id),
    ignore: (b) => c.ignore(b.dataset.id),
    topic: (b) => c.topic(b.dataset.id),
    there: (b) => c.markSent(b.dataset.id),
    'not-there': (b) => c.send(b.dataset.id, { confirm: true }),
    'use-ready': (b) => c.useReady(b.dataset.id),
  };

  on(view, 'click', (ev) => {
    const button = ev.target.closest('[data-act]');
    if (!button || !view.contains(button)) return;
    const act = button.dataset.act;
    // A double click or double tap must not reach the next comment that slid into the same place.
    if (GUARDED.has(act) && ev.detail > 0 && (!firstPress(act) || ev.detail > 1)) return;
    // The waiting reply's own Undo has no id on the sheet: it is the one the sheet shows.
    acts[act]?.(button);
  });
  on(view, 'input', (ev) => { if (ev.target.id === 'cm-text') typed(ev.target); });
  on(view, 'compositionstart', () => composing(true));
  on(view, 'compositionend', (ev) => { composing(false); if (ev.target.id === 'cm-text') typed(ev.target); });

  on(doc, 'keydown', (ev) => {
    if (session.asking() && ev.key === 'Escape') { session.answerLeave(false); return; } // Escape = stay
    // A held Enter would press the focused button again and again, and the focus moves between Send and Undo: one hold is one press.
    if (ev.key === 'Enter' && ev.repeat && !ev.target.closest?.(TYPING)) { ev.preventDefault(); return; }
    if (ev.ctrlKey || ev.metaKey || ev.altKey || ev.repeat || session.asking() || view.querySelector('#cm-desk').hidden) return;
    if (ev.target.closest?.(TYPING) || ev.target.closest?.('header')) return;
    const key = ev.key.length === 1 ? ev.key.toLowerCase() : ev.key;
    const step = key === 'j' || key === 'ArrowDown' ? 1 : key === 'k' || key === 'ArrowUp' ? -1 : 0;
    if (step) {
      if (ev.target.closest?.('.cm-said')) return; // a long comment scrolls with the arrows
      ev.preventDefault();
      c.move(step);
      focusSlip();
      return;
    }
    if (key === 'Enter') {
      // On a button or a link Enter is that button's own press. Only on the chosen slip, or on the page, it is the main button.
      const control = ev.target.closest?.('button, a, summary');
      if (control && !control.matches('.cm-slip[aria-current="true"]')) return;
      if (narrow.matches && !c.state.open) return;
      ev.preventDefault();
      c.main();
      return;
    }
    if (key === 'u') { c.undo(); return; }
    const id = currentId();
    if (!id || (key !== 'l' && key !== 'i')) return;
    if (key === 'l') c.later(id);
    else c.ignore(id);
    if (!narrow.matches) focusSlip();
  });

  on(win, 'popstate', (ev) => {
    Object.assign(c.state, ev.state?.cm === 'sheet' ? { id: ev.state.id, open: true } : { open: false });
    paint();
  });
  const again = () => {
    if (doc.visibilityState === 'hidden' || performance.now() - readAt < REFRESH_GAP_MS) return;
    readAt = performance.now();
    c.refresh();
  };
  on(win, 'focus', again);
  on(doc, 'visibilitychange', again);
  on(narrow, 'change', paint);
  return () => off.splice(0).forEach((fn) => fn());
}
