// UI3 step 9 (S4): drawing the editing parts into a page that is already there (browser only). A key never redraws the page: the status line, the Undo
// and Redo buttons, the counter and the bar are patched in their own slots, and only when their markup changed. A redraw of the whole page keeps the
// caret and the scroll of the box he is typing in.
import { countView, fieldsView, histView, noteView, noticeView, statusView } from './picture.edit.view.js';

// Where the focus goes when the button that had it is gone or grey: the other button of the pair, or after a choice the first box (the picked slide while the
// slides are open). Never the page start.
const FALLBACK = { undo: ['redo'], redo: ['undo'], 'cf-keep': ['first-box'], 'cf-use': ['first-box'], 'walk-prev': ['walk-next'], 'walk-next': ['walk-prev'] };

/** The focus key of the button in `view` that has the focus now (or null). */
export const focusKeyIn = (view) => { const a = document.activeElement; return a && view.contains(a) && a.dataset?.focus ? a.dataset.focus : null; };

/** After a draw: the focus goes back to the button that had it, or to its fallback; nothing happens when the focus is somewhere sensible already. */
export function restoreFocus(view, key) {
  if (!key) return;
  const a = document.activeElement;
  if (a && a !== document.body && document.documentElement.contains(a)) return;
  const find = (k) => (k === 'first-box' ? view.querySelector('.pic-fields .pic-field, .pic-pr[aria-selected="true"]') : view.querySelector(`[data-focus="${k}"]`));
  for (const k of [key, ...(FALLBACK[key] ?? [])]) {
    const el = find(k);
    if (el && !el.disabled) { el.focus({ preventScroll: true }); return; }
  }
}

/** Writes `markup` into the slot when it changed, and puts the focus back on the button that had it. */
export function patch(view, selector, markup) {
  const slot = view.querySelector(selector);
  const text = String(markup);
  if (!slot || slot.innerHTML === text) return;
  const active = document.activeElement;
  const key = active && slot.contains(active) ? active.dataset?.focus : null;
  slot.innerHTML = text;
  restoreFocus(view, key);
}

/** The slots a key or a save can change. */
export function fillLight(view, editor, extra = () => {}) {
  const v = editor.view();
  patch(view, '#pic-status', statusView(editor.status()));
  patch(view, '#pic-notice', noticeView(v));
  for (const slot of view.querySelectorAll('[data-note]')) patch(view, `[data-note="${slot.dataset.note}"]`, noteView(v.notes?.[slot.dataset.note]));
  patch(view, '#pic-hist', histView(v));
  patch(view, '#pic-count', countView(v));
  extra();
}

/** The fields of the slide on show (the slide changed). */
export function fillFields(view, editor) {
  patch(view, '#pic-fields', fieldsView(editor.view()));
}

/** Runs `draw` (a redraw of the whole page) and puts the caret, selection and scroll of the box he was typing in back. */
export function keepCaret(view, draw) {
  const a = document.activeElement;
  const name = a && view.contains(a) ? a.dataset?.field : null;
  const at = name ? { start: a.selectionStart, end: a.selectionEnd, top: a.scrollTop } : null;
  draw();
  if (!at || document.activeElement === a) return; // the very same box is still in use (the page was patched around it): nothing to put back
  const box = view.querySelector(`[data-field="${name}"]`);
  if (!box) return;
  box.focus({ preventScroll: true });
  try { box.setSelectionRange(at.start, at.end); } catch { /* a box with no selection */ }
  box.scrollTop = at.top;
}

/** The question of editing is a native modal dialog: the browser keeps Tab inside it and makes the page behind it inert. */
export function openEditDialog(view) {
  const dialog = view.querySelector('#pic-edit-dialog');
  if (!dialog || dialog.open) return;
  dialog.showModal();
  dialog.querySelector('[data-edit$="-stay"]')?.focus();
}
