// pp-toast-region (plan 3.2): short confirmations ("Saved", "Video moved" + Undo) for v2 pages. NEVER for errors: an error goes to the
// assertive region and stays until dismissed (plan 3.4 stateView). A toast is silent to a screen reader by itself: the sentence is
// spoken through the existing polite region (#announce-polite, core/a11y.js), so v2 keeps exactly two live regions (X9) and this file
// creates no third. Behaviour reference only: Basecoat 1.1.0 toast.js (MIT). It has no words of its own: the message, the Undo label and
// the words to announce all come from the caller (strings/en.js).
//
// Rules (Opus a11y review item 3; WCAG 2.2.1 Timing Adjustable, 2.1.1 Keyboard):
//  - A toast WITHOUT an action leaves after 8 s; it waits while the pointer is on it, then counts the full time again.
//  - A toast WITH an action (Undo) NEVER times out: a keyboard or screen-reader user cannot reach a button in 8 s. It stays until the
//    next toast, an explicit dismiss(), the Undo itself, or the next route change (hashchange). Only the newest action toast lives.
//  - Its announcement is text the caller passes (`announce`, e.g. "Video moved. Undo is available"), so a screen-reader user learns that
//    Undo exists; it is required with an action.
//  - TOAST ONLY AFTER A DIALOG CLOSES: a toast raised while a pp-dialog is open would sit inert and unseen under it (and a live region
//    outside an open modal is not spoken). It is queued and shown, and announced, right after the LAST open pp-dialog closes.
//    (A native <dialog> that is not a pp-dialog, like the command bar, is not counted: close it before raising a toast.)
//  - The shell can offer the pending Undo as a command: getUndo() -> { label, run } | null, runUndo() -> boolean.
import { announce, restoreFocus } from '../core/a11y.js';
import { dialogsOpen, afterDialogsClose } from './pp-dialog.js';

export const TOAST_MS = 8000;

const h = (doc, tag, attrs = {}, ...kids) => {
  const e = doc.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== undefined && v !== null && v !== false) e.setAttribute(k, v === true ? '' : String(v));
  e.append(...kids);
  return e;
};

const nonEmpty = (v) => typeof v === 'string' && v.trim() !== '';

/**
 * @param {object} [o]
 * @param {number} [o.duration]   milliseconds before a toast WITHOUT an action goes away (default 8000)
 * @param {{setTimeout: Function, clearTimeout: Function}} [o.timers]   tests only
 * @returns {{ toast: (message: string, opts?: {announce?: string, undo?: {label: string, onUndo: Function}}) => {el: Element|null, dismiss: () => void},
 *   dismissAll: () => void, count: () => number, getUndo: () => ({label: string, run: Function}|null), runUndo: () => boolean }}
 */
export function createToastRegion({ doc = globalThis.document, duration = TOAST_MS, timers = globalThis } = {}) {
  let container = null;
  let shown = []; // handles on screen, oldest first (replaced, never edited)
  let queue = []; // { message, options, cancelled, handle } waiting for the open dialogs to close
  let flushing = false;

  const containerEl = () => {
    if (!container?.isConnected) {
      container = h(doc, 'div', { class: 'pp-toasts' }); // plain: no role, no aria-live
      doc.body.append(container);
    }
    return container;
  };

  function show(message, { undo = null, announce: say = null } = {}) {
    for (const old of shown.filter((t) => t.undo)) old.dismiss(); // the next toast ends an action toast
    const undoBtn = undo ? h(doc, 'button', { type: 'button', class: 'pp-toast__undo' }, undo.label) : null;
    const el = h(doc, 'div', { class: 'pp-toast' }, h(doc, 'p', { class: 'pp-toast__text' }, message), ...(undoBtn ? [undoBtn] : []));
    let timer = null;
    let hovering = false;
    let returnTo = null;
    let done = false;

    const stop = () => {
      if (timer === null) return;
      timers.clearTimeout(timer);
      timer = null;
    };
    // only a toast without an action has a timer; the pointer on it holds it
    const arm = () => {
      stop();
      if (!undo && !hovering) timer = timers.setTimeout(dismiss, duration);
    };
    function dismiss() {
      if (done) return;
      done = true;
      stop();
      const hadFocus = el.contains(doc.activeElement);
      el.remove();
      shown = shown.filter((t) => t !== handle);
      if (hadFocus) restoreFocus(returnTo, doc.getElementById('view'));
    }
    const run = () => {
      if (done) return;
      dismiss(); // first, so focus is back before onUndo runs (it may open a dialog)
      undo.onUndo();
    };
    const handle = Object.freeze({ el, dismiss, undo: undo ? Object.freeze({ label: undo.label, run }) : null });

    el.addEventListener('pointerenter', () => { hovering = true; stop(); });
    el.addEventListener('pointerleave', () => { hovering = false; arm(); });
    el.addEventListener('focusin', (ev) => { // remember where focus came from, to give it back after Undo
      const from = ev.relatedTarget;
      if (from && from !== doc.body && !el.contains(from)) returnTo = from;
    });
    undoBtn?.addEventListener('click', run);

    containerEl().append(el);
    shown = [...shown, handle];
    announce('polite', say ?? message, doc, timers);
    arm();
    return handle;
  }

  function flush() {
    flushing = false;
    const waiting = queue;
    queue = [];
    for (const entry of waiting) if (!entry.cancelled) entry.handle = show(entry.message, entry.options);
  }

  function toast(message, options = {}) {
    if (!nonEmpty(message)) throw new TypeError('a toast needs a message');
    const { undo = null, announce: say = null } = options;
    if (undo && (!nonEmpty(undo.label) || typeof undo.onUndo !== 'function')) throw new TypeError('a toast action needs a label and onUndo');
    if (undo && !nonEmpty(say)) throw new TypeError('a toast with an action needs announce: the words that tell a screen-reader user the action exists');
    if (dialogsOpen(doc) === 0) return show(message, options);
    const entry = { message, options, cancelled: false, handle: null };
    queue = [...queue, entry];
    if (!flushing) {
      flushing = true;
      afterDialogsClose(doc, flush);
    }
    return Object.freeze({
      get el() { return entry.handle?.el ?? null; },
      dismiss() { entry.cancelled = true; entry.handle?.dismiss(); },
    });
  }

  const newestUndo = () => shown.filter((t) => t.undo).at(-1)?.undo ?? null;
  // a route change ends the toasts that offer an action: they belong to the page they were raised on
  doc.defaultView?.addEventListener('hashchange', () => {
    for (const t of shown.filter((x) => x.undo)) t.dismiss();
    for (const entry of queue.filter((e) => e.options.undo)) entry.cancelled = true;
  });

  return Object.freeze({
    toast,
    dismissAll: () => { for (const t of shown) t.dismiss(); },
    count: () => shown.length,
    getUndo: () => newestUndo(),
    runUndo: () => {
      const u = newestUndo();
      if (!u) return false;
      u.run();
      return true;
    },
  });
}

let shared = null;
const region = () => (shared ??= createToastRegion());

/** The toast of the page: toast('Saved'), toast('Video moved', { announce: 'Video moved. Undo is available', undo: { label, onUndo } }). */
export const toast = (message, options) => region().toast(message, options);
/** The Undo of the newest action toast, for a command bar: { label, run } or null. */
export const getUndo = () => region().getUndo();
/** Runs that Undo (and ends its toast); false when there is none. */
export const runUndo = () => region().runUndo();
