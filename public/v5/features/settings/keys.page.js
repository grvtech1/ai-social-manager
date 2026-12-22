// App v5 (UI3 Settings slice C1, keys): the keys part's live side in the page. It writes the fixed frame of keys.view.js once (a password field for each
// slot that is never given a value), fills each region from the controller's state (a region whose markup did not change is not touched, so a key that
// is being typed is never wiped by something else), and carries clicks and keys to the controller. Focus rules: a confirm opens with focus on Cancel;
// Cancel and Esc put focus back on the button that opened it; after a change focus stays on the control that was pressed, or goes to the slot's field;
// focus that is somewhere else is left alone. A typed key is read out of its field and the field is emptied BEFORE the controller is called (a Replace
// keeps the text in the field until it is confirmed, and empties it then). Browser only: the rules are in keys.ctl.js and keys.model.js, the markup in
// keys.view.js.
import { createKeysController } from './keys.ctl.js';
import { keysSkeletonView, keyRegionViews } from './keys.view.js';
import { slotOf, slotState } from './keys.model.js';
import { focusInPlace } from '../../core/focus-in-place.js';

const all = (box, selector) => [...(box?.querySelectorAll?.(selector) ?? [])];
const fidOf = (el) => el?.dataset?.fid ?? null;
const sectionOf = (el) => el?.closest?.('.acc-card')?.id ?? null;
const here = (el) => ({ fid: fidOf(el), section: sectionOf(el) });
const FIELD = 'key-in:';

/**
 * deps: view (the Settings page), doc, request(method, path, body), listen(type, fn) on the view, isAlive(), phone() (this page may not change
 * anything), onPhone() (the app said "laptop only"), blocked() (another part of the page has a request running), reload() (Reload page), timeZone.
 * Returns { show(name), redraw, reveal, wipe, busy, destroy }: show() reads the list (when the Accounts group is on screen) and then only scrolls to the
 * slot a deep link named; redraw() draws again after the page was written again; wipe() empties every typed key and closes a confirm.
 */
export function mountKeys({ view, doc, request, listen, isAlive, reload = () => doc.defaultView?.location?.reload?.(), phone, onPhone, blocked = () => false, timeZone }) {
  const ctl = createKeysController({ request, phone, onPhone, blocked, timeZone });
  const slot = () => view.querySelector('[data-slot="keys"]');
  let cache = new Map(); // the markup last written to each region
  let framed = null; // the slot the frame was written into
  let framedPhone = null; // and whether it was written for a phone (a phone's frame has no fields)
  let want = null; // { fids: [..], section }: where focus goes once the part it is on has been drawn
  let opener = null; // the control that opened the confirm that is open

  const findFid = (box, fid) => (fid ? all(box, '[data-fid]').find((el) => fidOf(el) === fid) ?? null : null);
  const findSection = (box, id) => (id ? all(box, '.acc-card').find((el) => el.id === id) ?? null : null);
  const fieldOf = (box, name) => findFid(box, `${FIELD}${name}`);

  function settleFocus(box, had) {
    const busy = ctl.state().busy !== null;
    if (want) {
      const el = want.fids.map((fid) => findFid(box, fid)).find(Boolean) ?? (busy ? null : findSection(box, want.section));
      if (el) { focusInPlace(el); want = null; return; }
      if (!busy) want = null;
    }
    if (!had || (doc.activeElement && box.contains(doc.activeElement))) return; // focus is still where it was, or was never in this part
    focusInPlace(findFid(box, had.fid) ?? findSection(box, had.section));
  }

  function paint() {
    const box = slot();
    if (!box || !isAlive()) return;
    const onPhone = phone();
    if (framed !== box || framedPhone !== onPhone) { box.innerHTML = String(keysSkeletonView({ phone: onPhone })); framed = box; framedPhone = onPhone; cache = new Map(); }
    const active = doc.activeElement;
    const had = active && box.contains(active) ? here(active) : null;
    const markup = keyRegionViews(ctl.state(), { phone: onPhone });
    for (const region of all(box, '[data-region]')) {
      const id = region.dataset.region;
      if (!Object.hasOwn(markup, id)) continue;
      const next = String(markup[id]);
      if (cache.get(id) === next) continue;
      region.innerHTML = next;
      cache.set(id, next);
    }
    settleFocus(box, had);
  }
  const stopListening = ctl.subscribe(paint);

  const wipeFields = (box) => { for (const el of all(box, '[data-acc-input]')) el.value = ''; };

  function wipe() {
    wipeFields(slot());
    ctl.cancel();
    opener = null;
  }

  /** A deep link only moves the eye: it scrolls to the slot and puts focus on its field (or its row on a phone). It sends nothing and reads nothing. */
  function reveal(name) {
    const id = slotOf(name);
    const box = slot();
    const target = id ? fieldOf(box, id) ?? all(box, '.key-row').find((el) => el.id === `key-${id}`) ?? null : null;
    if (!target) return false;
    target.scrollIntoView?.({ block: 'center' });
    target.focus?.({ preventScroll: true });
    return true;
  }

  /** The typed key of a slot, taken out of its field. `clear` empties the field BEFORE the controller is called. Null when nothing may be taken now. */
  function take(name, clear) {
    const field = fieldOf(slot(), name);
    if (!field || !ctl.canTake()) return null;
    const text = String(field.value ?? '');
    if (clear) field.value = '';
    return text;
  }

  const stay = (name) => ({ fids: [`${FIELD}${name}`], section: 'acc-keys' });

  function save(name) {
    const id = slotOf(name);
    let raw = id ? take(id, true) : null;
    if (raw === null) return;
    want = stay(id);
    ctl.save(id, raw);
    raw = null;
  }

  function replace(name, from) {
    const id = slotOf(name);
    let raw = id ? take(id, false) : null; // the text stays in the field until the person confirms
    if (raw === null) return;
    opener = from;
    want = { fids: ['cancel'], section: null };
    ctl.askReplace(id, raw);
    raw = null;
    if (!ctl.state().confirm) { want = null; opener = null; fieldOf(slot(), id)?.focus?.(); } // nothing to ask about: back to the field, with the reason beside it
  }

  function remove(name, from) {
    const id = slotOf(name);
    if (!id) return;
    opener = from;
    want = { fids: ['cancel'], section: null };
    ctl.askRemove(id);
    if (!ctl.state().confirm) { want = null; opener = null; }
  }

  function confirm() {
    const c = ctl.state().confirm;
    if (!c) return;
    let raw = c.kind === 'replace' ? take(c.name, true) : '';
    if (raw === null) return;
    const back = opener;
    opener = null;
    want = { fids: [back?.fid, ...stay(c.name).fids], section: 'acc-keys' };
    ctl.confirm(raw);
    raw = null;
  }

  function cancel() {
    const back = opener;
    opener = null;
    want = back ? { fids: [back.fid], section: back.section } : null;
    ctl.cancel();
  }

  const read = () => { if (!ctl.state().busy) ctl.load(); };

  // Every press is one of these: a fixed list, looked up by the button's own name.
  const ACTIONS = new Map([
    ['save', (el) => save(el.dataset.name)],
    ['replace', (el) => replace(el.dataset.name, here(el))],
    ['remove', (el) => remove(el.dataset.name, here(el))],
    ['confirm', () => confirm()],
    ['cancel', () => cancel()],
    ['refresh', read],
    ['retry', read],
    ['reload', () => reload()],
  ]);

  listen('click', (ev) => {
    const el = ev.target?.closest?.('[data-acc]');
    const box = slot();
    if (!el || !box || !box.contains(el) || !isAlive()) return;
    ACTIONS.get(el.dataset.acc)?.(el);
  });
  listen('keydown', (ev) => {
    const box = slot();
    if (!box || !isAlive()) return;
    if (ev.key === 'Escape' && ctl.state().confirm && box.contains(doc.activeElement)) { ev.preventDefault?.(); cancel(); return; }
    const field = ev.target;
    if (ev.key !== 'Enter' || field?.dataset?.accInput !== 'key' || !box.contains(field)) return;
    ev.preventDefault?.();
    const name = slotOf(String(fidOf(field) ?? '').slice(FIELD.length));
    if (!name) return;
    const st = slotState(ctl.state().keys.data, name);
    if (st === 'saved' || st === 'unknown') replace(name, here(field)); else save(name); // Enter does what the slot's own button does
  });

  return {
    show(name = null) {
      if (!slot()) return;
      paint();
      ctl.load();
      if (name) reveal(name);
    },
    redraw: paint,
    reveal,
    wipe,
    busy: () => ctl.state().busy !== null,
    /** Is a key typed in some field right now? (Leaving the page would lose it, so the leave guard asks. The text itself is never read out or kept here.) */
    typed: () => all(slot(), '[data-acc-input]').some((el) => el.dataset.accInput === 'key' && String(el.value ?? '') !== ''),
    destroy() { wipeFields(slot()); stopListening(); ctl.destroy(); },
  };
}
