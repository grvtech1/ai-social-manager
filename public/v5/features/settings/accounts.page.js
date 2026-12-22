// App v5 (UI3 Settings slice C1): the Accounts group's live part in the page. It writes the fixed frame of accounts.view.js once, fills each region from
// the controller's state (a region whose markup did not change is not touched, so a token that is being typed is never wiped by something else), and
// carries clicks and keys to the controller. Focus rules: a confirm opens with focus on Cancel; Cancel and Esc put focus back on the button that
// opened it; after a change focus stays on the control that was pressed, or goes to its card when that control is gone; focus that is somewhere else is
// left alone. The pasted token is read out of its field and the field is emptied BEFORE the controller is called. Browser only: the rules are in
// accounts.ctl.js and accounts.model.js, the markup in accounts.view.js and accounts.phone.view.js.
import { createAccountsController } from './accounts.ctl.js';
import { skeletonView, regionViews } from './accounts.view.js';
import { partOf } from './accounts.model.js';
import { focusInPlace } from '../../core/focus-in-place.js';

const all = (box, selector) => [...(box?.querySelectorAll?.(selector) ?? [])];
const fidOf = (el) => el?.dataset?.fid ?? null;
const sectionOf = (el) => el?.closest?.('.acc-card')?.id ?? null;
const here = (el) => ({ fid: fidOf(el), section: sectionOf(el) });

/** A blank tab, opened inside the press (a tab opened later is blocked), cut off from this page. Null when the browser refused it. */
function openTab(win) {
  let tab = null;
  try {
    tab = win?.open?.('about:blank', '_blank') ?? null;
    if (tab) tab.opener = null;
  } catch (err) {
    tab = null; // a browser that refuses a new tab: the controller tells the person to allow pop-ups
  }
  if (!tab) return null;
  return Object.freeze({
    go(url) { tab.location.href = url; },
    close() { try { tab.close(); } catch (err) { /* a tab that is already gone */ } },
  });
}

/**
 * deps: view (the Settings page), doc, win, request(method, path, body), listen(type, fn) on the view, isAlive(), phone() (this page may not change
 * anything), onPhone() (the app said "laptop only"), blocked() (the keys part has a request running), reload() (Reload page), now(), timeZone.
 * Returns { show(part), redraw, reveal, wipe, busy, destroy }: show() reads the parts (when the Accounts group is on screen) and then only scrolls to the
 * part a deep link named; redraw() draws again after the page was written again; wipe() empties any typed token and hides a pairing code.
 */
export function mountAccounts({ view, doc, win, request, listen, isAlive, reload = () => win?.location?.reload?.(), phone, onPhone, blocked = () => false, now = () => new Date(), timeZone }) {
  const ctl = createAccountsController({ request, phone, onPhone, blocked, now, timeZone });
  const slot = () => view.querySelector('[data-slot="accounts"]');
  let cache = new Map(); // the markup last written to each region
  let framed = null; // the slot the frame was written into
  let want = null; // { fid, section }: where focus goes once the part it is on has been drawn
  let opener = null; // the control that opened the confirm that is open

  const findFid = (box, fid) => (fid ? all(box, '[data-fid]').find((el) => fidOf(el) === fid) ?? null : null);
  const findSection = (box, id) => (id ? all(box, '.acc-card').find((el) => el.id === id) ?? null : null);

  function settleFocus(box, had) {
    const busy = ctl.state().busy !== null;
    if (want) {
      const el = findFid(box, want.fid) ?? (busy ? null : findSection(box, want.section));
      if (el) { focusInPlace(el); want = null; return; }
      if (!busy) want = null;
    }
    if (!had || (doc.activeElement && box.contains(doc.activeElement))) return; // focus is still where it was, or was never in this part
    focusInPlace(findFid(box, had.fid) ?? findSection(box, had.section));
  }

  function paint() {
    const box = slot();
    if (!box || !isAlive()) return;
    if (framed !== box) { box.innerHTML = String(skeletonView()); framed = box; cache = new Map(); }
    const active = doc.activeElement;
    const had = active && box.contains(active) ? here(active) : null;
    const markup = regionViews(ctl.state(), { phone: phone(), now: now(), timeZone });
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

  /** The typed token and the chosen Page, taken out of their fields; the token field is empty BEFORE the controller is called. */
  function sendToken() {
    const box = slot();
    if (!box || !isAlive() || !ctl.canSubmitToken()) return;
    const fields = all(box, '[data-acc-input]');
    const tokenField = fields.find((el) => el.dataset.accInput === 'token');
    const pageField = fields.find((el) => el.dataset.accInput === 'page');
    let raw = tokenField ? String(tokenField.value ?? '') : '';
    const pageId = pageField?.value ? String(pageField.value) : null;
    if (tokenField) tokenField.value = '';
    want = { fid: tokenField ? fidOf(tokenField) : null, section: null }; // a wrong token: focus is back on the (empty) field for another try
    ctl.submitToken(raw, pageId);
    raw = null;
  }

  const wipeFields = (box) => { for (const el of all(box, '[data-acc-input]')) if (el.dataset.accInput === 'token') el.value = ''; };

  function wipe() {
    wipeFields(slot());
    ctl.closeToken();
    ctl.hideCode();
    ctl.cancel();
    opener = null;
  }

  /** A deep link only moves the eye: it scrolls to the part and puts focus on it. It sends nothing and reads nothing. */
  function reveal(part) {
    const id = partOf(part);
    const target = id ? findSection(slot(), `acc-${id}`) : null;
    if (!target) return false;
    target.scrollIntoView?.({ block: 'start' });
    target.focus?.({ preventScroll: true });
    return true;
  }

  const ask = (el, fn) => { opener = here(el); want = { fid: 'cancel', section: null }; fn(); if (!ctl.state().confirm && !ctl.state().busy) { want = null; opener = null; } };
  const cancel = () => { want = opener; opener = null; ctl.cancel(); };
  const read = () => { if (!ctl.state().busy) ctl.load(); };

  // Every press is one of these: a fixed list, looked up by the button's own name.
  const ACTIONS = new Map([
    ['connect', (el) => ctl.connect(el.dataset.platform, openTab(win))],
    ['disconnect', (el) => ask(el, () => ctl.askDisconnect(el.dataset.platform))],
    ['token-open', (el) => { want = { fid: `token-in:${el.dataset.platform}`, section: null }; ctl.openToken(el.dataset.platform); }],
    ['token-send', () => sendToken()],
    ['token-close', (el) => { want = { fid: `token-open:${ctl.state().token?.platform}`, section: sectionOf(el) }; ctl.closeToken(); }],
    ['reset-trial', () => ctl.resetTrial()],
    ['fb-toggle', (el) => ask(el, () => ctl.fbToggle())],
    ['fb-check', () => ctl.checkFb()],
    ['confirm', () => { want = opener; opener = null; ctl.confirm(); }],
    ['cancel', () => cancel()],
    ['serve-on', () => ctl.serve(true)],
    ['serve-off', () => ctl.serve(false)],
    ['pair', () => { want = { fid: 'code', section: null }; ctl.pair(); }],
    ['pair-hide', () => ctl.hideCode()],
    ['device-remove', (el) => ask(el, () => ctl.askRemove(el.dataset.device))],
    ['tg-pair', () => ctl.tgPair()],
    ['tg-test', () => ctl.tgTest()],
    ['tg-unpair', (el) => ask(el, () => ctl.askUnpair())],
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
    if (ev.key === 'Enter' && field?.dataset?.accInput === 'token' && box.contains(field)) { ev.preventDefault?.(); sendToken(); }
  });

  return {
    show(part = null) {
      if (!slot()) return;
      paint();
      ctl.load();
      if (part) reveal(part);
    },
    redraw: paint,
    reveal,
    wipe,
    busy: () => ctl.state().busy !== null,
    /** Is a token typed in its field right now? (Leaving the page would lose it, so the leave guard asks. The text itself is never read out or kept here.) */
    typed: () => all(slot(), '[data-acc-input]').some((el) => el.dataset.accInput === 'token' && String(el.value ?? '') !== ''),
    destroy() { wipeFields(slot()); stopListening(); ctl.destroy(); },
  };
}
