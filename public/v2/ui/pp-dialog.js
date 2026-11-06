// pp-dialog (plan 3.2, X10): one modal dialog for the whole v2 app. Native <dialog>.showModal() makes the page behind it inert and gives
// the top layer; on top of that this file adds what the browser does not: Tab and Shift+Tab WRAP inside the dialog (Chrome would walk
// out to its own toolbar, F2 review item 5), Esc and the backdrop close it, focus goes in by the X10 rule and comes back to the opener.
// Built from DOM calls, never innerHTML: a title or text can never become markup. It contains no words: the caller passes every label
// (from strings/en.js). Pure at import (no document read), so it runs under node --test with a fake DOM.
// A screen reader does not read live regions that sit outside an open modal: say "saved" AFTER close(), not before.
import { restoreFocus } from '../core/a11y.js';

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])';
const FIELD = 'input:not([type="hidden"]):not([disabled]), select:not([disabled]), textarea:not([disabled])';

let counter = 0; // makes the title and body ids of each dialog unique

// Which pp-dialogs are open on a page, so the toast region can wait for the last one to close (a toast under a modal is inert and unseen).
const openByDoc = new WeakMap(); // doc -> array of open handles (replaced, never edited)
const idleByDoc = new WeakMap(); // doc -> callbacks for "no pp-dialog is open any more"
export const dialogsOpen = (doc) => (openByDoc.get(doc) ?? []).length;
/** Runs `fn` now when no pp-dialog is open on `doc`, else once, right after the last one has closed and given focus back. */
export function afterDialogsClose(doc, fn) {
  if (dialogsOpen(doc) === 0) { fn(); return; }
  idleByDoc.set(doc, [...(idleByDoc.get(doc) ?? []), fn]);
}

const h = (doc, tag, attrs = {}, ...kids) => {
  const e = doc.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== undefined && v !== null && v !== false) e.setAttribute(k, v === true ? '' : String(v));
  e.append(...kids);
  return e;
};

/** Puts a string (as text), a node, nodes, or whatever a function builds into `target`. */
function fill(target, value, handle) {
  if (value === undefined || value === null) return;
  if (typeof value === 'function') value(target, handle);
  else if (Array.isArray(value)) target.append(...value);
  else target.append(value);
}

/** A button for a dialog footer. variant: 'quiet' (Cancel), 'primary', 'danger'. role is a hook for initialFocus selectors. */
export function dialogButton(doc, { label, variant = 'quiet', role = null, onClick = null }) {
  const b = h(doc, 'button', { type: 'button', class: 'pp-dialog__btn', 'data-variant': variant, 'data-dialog-role': role }, label);
  if (onClick) b.addEventListener('click', onClick);
  return b;
}

/**
 * Builds a dialog; call open() to show it. Returns { el, titleEl, bodyEl, footerEl, open(), close(result), isOpen(), closed }.
 * `closed` is a promise of the result passed to close() (undefined for Esc, the backdrop and the X).
 *
 * @param {object} o
 * @param {string} o.title                 shown as the h2 and used as the dialog's name
 * @param {string|Node|Function} [o.content]  text, a node, or (bodyEl, handle) => void
 * @param {Node|Node[]|Function} [o.footer]   buttons, Cancel first then the primary; the footer is hidden when empty
 * @param {string} [o.closeLabel]          words for the X button; no X without it
 * @param {boolean} [o.sheet]              bottom sheet under 48rem, with a grabber (the CSS decides the width)
 * @param {boolean} [o.danger]             alertdialog; the backdrop does not dismiss it
 * @param {boolean} [o.dismissOnBackdrop]  default: not danger
 * @param {string|Element} [o.initialFocus] 'title', a selector inside the dialog, or an element; default: first field, else the title (X10)
 * @param {boolean} [o.describeBody]       the body is the dialog's description (confirm dialogs)
 * @param {Element} [o.opener]             where focus returns; default: the focused element when open() runs
 * @param {Function} [o.onClose]           called once with the result
 */
export function createDialog({
  title, content = null, footer = null, closeLabel = '', sheet = false, danger = false, dismissOnBackdrop = !danger,
  initialFocus = null, describeBody = false, opener = null, onClose = null, doc = globalThis.document,
}) {
  if (typeof title !== 'string' || title === '') throw new TypeError('pp-dialog needs a title');
  counter += 1;
  const uid = `pp-dialog-${counter}`;
  const titleEl = h(doc, 'h2', { id: `${uid}-title`, class: 'pp-dialog__title', tabindex: '-1' }, title);
  const bodyEl = h(doc, 'div', { id: `${uid}-body`, class: 'pp-dialog__body' });
  const footerEl = h(doc, 'div', { class: 'pp-dialog__foot' });
  const x = closeLabel
    ? h(doc, 'button', { type: 'button', class: 'pp-dialog__x', 'aria-label': closeLabel }, h(doc, 'span', { 'aria-hidden': 'true' }, '×'))
    : null;
  const head = h(doc, 'div', { class: 'pp-dialog__head' }, titleEl, ...(x ? [x] : []));
  const grabber = sheet ? h(doc, 'span', { class: 'pp-dialog__grabber', 'aria-hidden': 'true' }) : null;
  const panel = h(doc, 'div', { class: 'pp-dialog__panel' }, ...(grabber ? [grabber] : []), head, bodyEl, footerEl);
  const el = h(doc, 'dialog', {
    class: 'pp-dialog', 'aria-labelledby': titleEl.id, 'aria-describedby': describeBody ? bodyEl.id : null,
    role: danger ? 'alertdialog' : null, 'data-sheet': sheet ? true : null,
  }, panel);

  let state = 'new'; // new -> open -> closed
  let returnTo = null;
  let resolveClosed;
  const closed = new Promise((resolve) => { resolveClosed = resolve; });

  // querySelectorAll gives a NodeList (no filter/find/map): Array.from first
  const tabbables = () => Array.from(el.querySelectorAll(FOCUSABLE)).filter((e) => e.tabIndex >= 0 && e.getClientRects().length > 0);

  function onKeydown(ev) {
    if (ev.key === 'Escape') {
      if (ev.defaultPrevented) return; // a widget inside (an open menu) has used this Esc
      ev.preventDefault();
      close();
      return;
    }
    if (ev.key !== 'Tab') return;
    const items = tabbables();
    if (items.length === 0) {
      ev.preventDefault();
      titleEl.focus({ preventScroll: true });
      return;
    }
    const at = items.indexOf(doc.activeElement); // -1: on the title or the dialog itself
    if (ev.shiftKey && at <= 0) {
      ev.preventDefault();
      items.at(-1).focus({ preventScroll: true });
    } else if (!ev.shiftKey && (at === -1 || at === items.length - 1)) {
      ev.preventDefault();
      items[0].focus({ preventScroll: true });
    }
  }

  // The backdrop is the <dialog> element itself (it has no padding of its own): a click counts only when the press began there too.
  let pressedOnBackdrop = false;
  el.addEventListener('pointerdown', (ev) => { pressedOnBackdrop = ev.target === el; });
  el.addEventListener('click', (ev) => {
    if (ev.target === el && pressedOnBackdrop && dismissOnBackdrop) close();
    pressedOnBackdrop = false;
  });
  el.addEventListener('keydown', onKeydown);
  // The browser's own close request (Esc when nothing handled it, the Android back gesture): go through close() so focus returns.
  el.addEventListener('cancel', (ev) => { ev.preventDefault(); close(); });
  // The browser can close the <dialog> itself without a cancel anyone could stop (a second Android back gesture makes `cancel` non-cancelable).
  // Then close() still has to run, or `state` stays 'open', `closed` never settles and the open-dialog registry keeps this dialog. After a
  // close() of our own this event finds state 'closed' and does nothing. (R4-V2 P4-B3 N1.)
  el.addEventListener('close', () => { if (state === 'open') close(); });
  x?.addEventListener('click', () => close());

  function focusInitial() {
    let target = null;
    if (initialFocus && typeof initialFocus === 'object') target = initialFocus;
    else if (typeof initialFocus === 'string' && initialFocus !== 'title') target = el.querySelector(initialFocus);
    else if (initialFocus !== 'title') target = Array.from(bodyEl.querySelectorAll(FIELD)).find((f) => f.getClientRects().length > 0) ?? null;
    (target ?? titleEl).focus({ preventScroll: true });
  }

  // A body taller than its box scrolls, and a scrolling box a keyboard cannot reach is a trap (WCAG 2.1.1): while it overflows (long text,
  // 400 percent zoom) the body is a focusable region named by the title; when it fits it is plain. Checked on open and on every resize or zoom.
  function checkOverflow() {
    if (bodyEl.scrollHeight > bodyEl.clientHeight) {
      bodyEl.setAttribute('tabindex', '0');
      bodyEl.setAttribute('role', 'region');
      bodyEl.setAttribute('aria-labelledby', titleEl.id);
    } else {
      bodyEl.removeAttribute('tabindex');
      bodyEl.removeAttribute('role');
      bodyEl.removeAttribute('aria-labelledby');
    }
  }

  function open() {
    if (state !== 'new') return handle;
    state = 'open';
    const active = opener ?? doc.activeElement;
    returnTo = active && active !== doc.body ? active : null;
    openByDoc.set(doc, [...(openByDoc.get(doc) ?? []), handle]);
    doc.body.append(el);
    el.showModal();
    checkOverflow();
    doc.defaultView?.addEventListener('resize', checkOverflow);
    focusInitial();
    return handle;
  }

  function close(result) {
    if (state !== 'open') return;
    state = 'closed';
    doc.defaultView?.removeEventListener('resize', checkOverflow);
    if (el.open) el.close();
    el.remove();
    restoreFocus(returnTo, doc.getElementById('view'));
    resolveClosed(result);
    onClose?.(result);
    const stillOpen = (openByDoc.get(doc) ?? []).filter((d) => d !== handle);
    openByDoc.set(doc, stillOpen);
    if (stillOpen.length === 0) {
      const waiting = idleByDoc.get(doc) ?? [];
      idleByDoc.delete(doc);
      for (const fn of waiting) fn();
    }
  }

  const handle = Object.freeze({ el, titleEl, bodyEl, footerEl, open, close, isOpen: () => state === 'open', closed });
  fill(bodyEl, content, handle);
  fill(footerEl, footer, handle);
  footerEl.hidden = footerEl.childNodes.length === 0;
  return handle;
}

/** createDialog(options).open(): the usual call. */
export function openDialog(options) {
  return createDialog(options).open();
}
