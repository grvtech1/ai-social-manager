// App v5 (UI3 Settings B3, System): the Series list card's live side in the page. It writes the fixed frame of series.view.js once, fills each region from the
// controller's state, and carries clicks, typing and keys to the controller. The list of boxes is drawn again only when the list itself changes (adding,
// removing, a question, discarding, reading, saving): typing is read out of the box into the draft and nothing is drawn, so the box being typed in is never
// replaced. Focus rules: a question opens with focus on Cancel; Cancel and Esc put focus back on the Remove button that opened it; Confirm moves it to Add;
// Add moves it to the new series' code; a refusal moves it to the field it names; a press that redraws its own button keeps focus on that button. A deep link
// only scrolls to the card. Browser only: the rules are in series.ctl.js and series.model.js, the markup in series.view.js.
import { createSeriesController } from './series.ctl.js';
import { seriesSkeletonView, seriesRegionViews, itemsKey } from './series.view.js';
import { SERIES_PART } from './series.model.js';
import { focusInPlace } from '../../core/focus-in-place.js';

const all = (box, selector) => [...(box?.querySelectorAll?.(selector) ?? [])];
const fidOf = (el) => el?.dataset?.fid ?? null;

/**
 * deps: view (the Settings page), doc, request(method, path, body), listen(type, fn) on the view, isAlive(), initial (the page's `settings.series` as it read it),
 * phone() (this page may not change anything), onPhone() (the app said "laptop only"), blocked() (another part of the page has a request running), reload().
 * Returns { show(field), redraw, reveal, close, discard, busy, dirty, state, destroy }: show() draws and, for the card's own deep link, only scrolls to it;
 * redraw() draws again after the page was written again; close() closes a question that is open (the typed list stays).
 */
export function mountSeries({ view, doc, request, listen, isAlive, reload = () => doc.defaultView?.location?.reload?.(), initial, phone, onPhone, blocked = () => false }) {
  const ctl = createSeriesController({ request, initial, phone, onPhone, blocked });
  const slot = () => view.querySelector('[data-slot="series"]');
  let cache = new Map(); // the markup (or key) last written to each region
  let framed = null; // the slot the frame was written into
  let want = null; // the focus name focus goes to once the part it is on has been drawn
  let opener = null; // the focus name of the Remove button that opened the question that is open
  let handled = null; // the last focus request of the controller that was carried out

  const findFid = (box, fid) => (fid ? all(box, '[data-fid]').find((el) => fidOf(el) === fid) ?? null : null);
  const targetFid = (focus) => (focus.field === 'add' ? 'add' : `in:${focus.uid}:${focus.field}`);

  function settleFocus(box, had) {
    const state = ctl.state();
    if (want) {
      const el = findFid(box, want);
      if (el) { want = null; focusInPlace(el); return; }
      if (!state.busy) want = null;
    }
    if (state.focus && state.focus !== handled) {
      handled = state.focus;
      const el = findFid(box, targetFid(state.focus));
      if (el) { focusInPlace(el); return; }
    }
    if (!had || (doc.activeElement && box.contains(doc.activeElement))) return; // focus is still where it was, or was never in this card
    focusInPlace(findFid(box, had)); // the button that was pressed was drawn again: focus goes back to it
  }

  function paint() {
    const box = slot();
    if (!box || !isAlive()) return;
    const onPhone = phone();
    if (framed !== box) { box.innerHTML = String(seriesSkeletonView()); framed = box; cache = new Map(); }
    const active = doc.activeElement;
    const had = active && box.contains(active) ? fidOf(active) : null;
    const state = ctl.state();
    const markup = seriesRegionViews(state, { phone: onPhone });
    for (const region of all(box, '[data-region]')) {
      const id = region.dataset.region;
      if (!Object.hasOwn(markup, id)) continue;
      const mark = id === 'ser-items' ? itemsKey(state, onPhone) : String(markup[id]); // the list is drawn again only when the list changed, never for typing
      if (cache.get(id) === mark) continue;
      region.innerHTML = String(markup[id]);
      cache.set(id, mark);
    }
    settleFocus(box, had);
  }
  const stopListening = ctl.subscribe(paint);

  /** A deep link only moves the eye: it scrolls to the card and puts focus on it. It sends nothing and reads nothing. */
  function reveal() {
    const card = slot()?.querySelector?.('#ser-card');
    if (!card) return false;
    card.scrollIntoView?.({ block: 'start' });
    card.focus?.({ preventScroll: true });
    return true;
  }

  function remove(el) {
    opener = fidOf(el);
    want = 'cancel';
    ctl.askRemove(el.dataset.uid);
    if (!ctl.state().confirm) { want = null; opener = null; }
  }

  function cancel() {
    want = opener;
    opener = null;
    ctl.cancel();
  }

  function confirm() {
    opener = null;
    want = null;
    ctl.confirmRemove();
  }

  // Every press is one of these: a fixed list, looked up by the button's own name.
  const ACTIONS = new Map([
    ['add', () => ctl.add()],
    ['remove', remove],
    ['confirm', confirm],
    ['cancel', cancel],
    ['save', () => ctl.save()],
    ['revert', () => ctl.revert()],
    ['retry', () => ctl.load()],
    ['reload', () => reload()],
  ]);

  const mine = (el) => { const box = slot(); return Boolean(el && box && box.contains(el) && isAlive()); };

  listen('click', (ev) => {
    const el = ev.target?.closest?.('[data-ser]');
    if (!mine(el)) return;
    ACTIONS.get(el.dataset.ser)?.(el);
  });
  const typed = (ev) => {
    const el = ev.target?.closest?.('[data-ser-in]');
    if (!mine(el)) return;
    ctl.edit(el.dataset.uid, el.dataset.field, el.dataset.field === 'needsDemo' ? el.checked === true : el.value);
  };
  listen('input', typed);
  listen('change', typed);
  listen('keydown', (ev) => {
    const box = slot();
    if (!box || !isAlive()) return;
    if (ev.key === 'Escape' && ctl.state().confirm && box.contains(doc.activeElement)) { ev.preventDefault?.(); cancel(); }
  });

  return {
    show(field = null) {
      if (!slot()) return;
      paint();
      if (field === SERIES_PART) reveal();
    },
    redraw: paint,
    reveal,
    close() { opener = null; want = null; ctl.cancel(); },
    discard: () => ctl.revert(),
    busy: () => ctl.state().busy,
    /** Is there a change that is not saved? (Leaving the page would lose it, so the leave guard asks.) */
    dirty: () => ctl.dirty(),
    state: () => ctl.state(),
    destroy() { stopListening(); ctl.destroy(); },
  };
}
