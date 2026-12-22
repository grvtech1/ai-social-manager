// App v5 (UI3 Settings slice B1): the Safety panel in the page. It draws safety.view.js from the controller's state, and carries the clicks and the
// keys to the controller. The focus rules are here: a confirm opens with focus on Cancel, Esc and Cancel put focus back on the button that
// opened it, and after a change focus stays on the control that was pressed. Browser only: the rules are in safety.ctl.js and safety.model.js.
import { createSafetyController } from './safety.ctl.js';
import { safetyView } from './safety.view.js';
import { PAUSE_KEYS } from './safety.model.js';

const STOP = '[data-saf="stop"]';
const SUMMARY = '#saf-sum';
const RETRY = '[data-saf="retry"]';
const RELOAD = '[data-saf="reload"]';

/**
 * deps: view (the Settings page), doc, request(method, path, body), listen(type, fn) on the view, isAlive(), phone() (this page may not
 * release or resume), onPhone() (the app said "laptop only": the page limits itself too), reload() (Reload page, for a page that is out of date).
 * Returns { show, redraw, destroy }: show() reads the state (when the Safety group is on screen), redraw() draws it again after the page was redrawn.
 */
export function mountSafety({ view, doc, request, listen, isAlive, phone, onPhone, reload = () => doc.defaultView?.location?.reload?.() }) {
  const ctl = createSafetyController({ request, phone, onPhone });
  const slot = () => view.querySelector('[data-slot="safety"]');
  let confirmOpen = false;
  let refocus = null; // the control that takes focus back after the next drawing, until the change is done

  function paint() {
    const box = slot();
    if (!box || !isAlive()) return;
    const state = ctl.state();
    const active = doc.activeElement;
    const mine = !active || active === doc.body || box.contains(active); // focus on something else (another group, a field) is left alone
    box.innerHTML = String(safetyView(state, { phone: phone() }));
    const opened = Boolean(state.confirm) && !confirmOpen;
    const closed = !state.confirm && confirmOpen;
    confirmOpen = Boolean(state.confirm);
    const settled = !state.busy && state.phase !== 'loading';
    if (mine && (opened || closed || refocus)) {
      let target = opened ? box.querySelector('[data-saf="cancel"]') : box.querySelector(refocus ?? STOP);
      // The control that was used is gone (a pause switch when the state became unknown): once things settle, focus goes to the way forward
      // (Try again or Reload page, else the Stop button), never to the page. While the state is still being read it waits for the new drawing.
      if (!target && (settled || !refocus)) target = (state.phase === 'failed' ? box.querySelector(RETRY) ?? box.querySelector(RELOAD) ?? box.querySelector(STOP) : box.querySelector(STOP)) ?? box.querySelector(SUMMARY);
      // A question opens where it stands and is brought in only as far as needed: a focus that jumps the page would put a switch under a second tap.
      target?.focus?.(opened ? { preventScroll: true } : undefined);
      if (opened) box.querySelector('[data-saf-confirm]')?.scrollIntoView?.({ block: 'nearest' });
    }
    if (settled) refocus = null; // kept while a request runs or the state is being read
  }
  const stopListening = ctl.subscribe(paint);

  const selectorOf = (el) => (el.dataset.saf === 'pause' && PAUSE_KEYS.includes(el.dataset.key) ? `[data-saf="pause"][data-key="${el.dataset.key}"]` : `[data-saf="${el.dataset.saf}"]`);

  listen('click', (ev) => {
    const el = ev.target?.closest?.('[data-saf]');
    const box = slot();
    if (!el || !box || !box.contains(el) || !isAlive()) return;
    switch (el.dataset.saf) {
      case 'stop': if (ctl.state().confirm) box.querySelector('[data-saf="cancel"]')?.focus(); else ctl.askStop(); break; // again: to Cancel
      case 'cancel': refocus = STOP; ctl.cancelConfirm(); break;
      case 'confirm': refocus = STOP; ctl.confirmStop(); break;
      case 'pause': refocus = selectorOf(el); ctl.togglePause(el.dataset.key); break;
      case 'retry': refocus = SUMMARY; ctl.load(); break;
      case 'reload': reload(); break;
      default: break;
    }
  });
  listen('keydown', (ev) => {
    if (ev.key !== 'Escape' || !ctl.state().confirm || !slot() || !isAlive()) return;
    ev.preventDefault?.();
    refocus = STOP;
    ctl.cancelConfirm();
  });

  return {
    show() { if (slot() && !ctl.state().busy) ctl.load(); },
    redraw: paint,
    destroy() { stopListening(); ctl.destroy(); },
  };
}
