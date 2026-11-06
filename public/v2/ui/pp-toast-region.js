// pp-toast-region (plan 3.2): short confirmations ("Saved", "Video moved" + Undo) for v2 pages. NEVER for errors: an error goes to the
// assertive region and stays until dismissed (plan 3.4 stateView). A toast is silent to a screen reader by itself: the sentence is
// spoken through the existing polite region (#announce-polite, core/a11y.js), so v2 keeps exactly two live regions (X9) and this file
// creates no third. A toast lasts 8 s; while the pointer is on it or focus is inside it, it waits (WCAG 2.2.1), then counts the full
// time again. After Undo is used from the keyboard, focus goes back to where it was. Behaviour reference only: Basecoat 1.1.0 toast.js (MIT).
// It has no words of its own: the message and the Undo label come from the caller (strings/en.js).
import { announce, restoreFocus } from '../core/a11y.js';

export const TOAST_MS = 8000;

const h = (doc, tag, attrs = {}, ...kids) => {
  const e = doc.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== undefined && v !== null && v !== false) e.setAttribute(k, v === true ? '' : String(v));
  e.append(...kids);
  return e;
};

/**
 * @param {object} [o]
 * @param {number} [o.duration]   milliseconds before a toast goes away (default 8000)
 * @param {{setTimeout: Function, clearTimeout: Function}} [o.timers]   tests only
 * @returns {{ toast: (message: string, opts?: {undo?: {label: string, onUndo: Function}}) => {el: Element, dismiss: () => void}, dismissAll: () => void, count: () => number }}
 */
export function createToastRegion({ doc = globalThis.document, duration = TOAST_MS, timers = globalThis } = {}) {
  let container = null;
  const active = new Set();
  const containerEl = () => {
    if (!container?.isConnected) {
      container = h(doc, 'div', { class: 'pp-toasts' }); // plain: no role, no aria-live
      doc.body.append(container);
    }
    return container;
  };

  function toast(message, { undo = null } = {}) {
    if (typeof message !== 'string' || message.trim() === '') throw new TypeError('a toast needs a message');
    if (undo && (typeof undo.label !== 'string' || undo.label === '' || typeof undo.onUndo !== 'function')) throw new TypeError('a toast action needs a label and onUndo');
    const undoBtn = undo ? h(doc, 'button', { type: 'button', class: 'pp-toast__undo' }, undo.label) : null;
    const el = h(doc, 'div', { class: 'pp-toast' }, h(doc, 'p', { class: 'pp-toast__text' }, message), ...(undoBtn ? [undoBtn] : []));
    let timer = null;
    let hovering = false;
    let focused = false;
    let returnTo = null;
    let done = false;

    const stop = () => {
      if (timer === null) return;
      timers.clearTimeout(timer);
      timer = null;
    };
    const arm = () => {
      stop();
      if (!hovering && !focused) timer = timers.setTimeout(dismiss, duration);
    };
    function dismiss() {
      if (done) return;
      done = true;
      stop();
      const hadFocus = el.contains(doc.activeElement);
      el.remove();
      active.delete(handle);
      if (hadFocus) restoreFocus(returnTo, doc.getElementById('view'));
    }
    const handle = Object.freeze({ el, dismiss });

    el.addEventListener('pointerenter', () => { hovering = true; stop(); });
    el.addEventListener('pointerleave', () => { hovering = false; arm(); });
    el.addEventListener('focusin', (ev) => {
      focused = true;
      stop();
      const from = ev.relatedTarget;
      if (from && from !== doc.body && !el.contains(from)) returnTo = from;
    });
    el.addEventListener('focusout', (ev) => {
      if (el.contains(ev.relatedTarget)) return;
      focused = false;
      arm();
    });
    undoBtn?.addEventListener('click', () => {
      if (done) return;
      dismiss(); // first, so focus is back before onUndo runs (it may open a dialog)
      undo.onUndo();
    });

    containerEl().append(el);
    active.add(handle);
    announce('polite', message, doc);
    arm();
    return handle;
  }

  return Object.freeze({
    toast,
    dismissAll: () => { for (const t of [...active]) t.dismiss(); },
    count: () => active.size,
  });
}

let shared = null;

/** The toast of the page: toast('Saved'), toast('Video moved', { undo: { label, onUndo } }). */
export function toast(message, options) {
  shared ??= createToastRegion();
  return shared.toast(message, options);
}
