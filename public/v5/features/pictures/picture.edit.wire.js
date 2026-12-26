// UI3 step 9 (S4): the presses, typing and keys of the editing parts (browser only; `doc` and `win` are handed in, so it runs on a hand-made page too).
// Typing only tells the editor; the autosave decides when anything is sent. A button that sends is let through once (core/write-guard.js).
// Ctrl+Z and Ctrl+Y undo and redo outside text boxes only: inside one the browser's own undo stays.
import { createWriteGuard } from '../../core/write-guard.js';

const SENDS = new Set(['undo', 'redo', 'retry', 'keep']);
const SLIDE_FIELD = /^slide-(\d)-([A-Za-z]{1,24})$/;
const EDITABLE = 'input, textarea, select, [contenteditable]';

/** Returns { quiet(fn) }: runs fn (a redraw of the page) without the fields it removes counting as "he left the field". */
export function wireEdit({ view, doc, win, editor, signal }) {
  const allow = createWriteGuard();
  let redrawing = false;

  view.addEventListener('click', (ev) => {
    const button = ev.target.closest?.('[data-edit]');
    if (!button || button.disabled) return;
    const act = button.dataset.edit;
    if (SENDS.has(act) && !allow(act)) return;
    const calls = {
      open: () => editor.open(), slides: () => editor.openSlides(), done: () => editor.close(), unlock: () => editor.askUnlock(), 'unlock-slides': () => editor.askUnlock('slides'),
      'unlock-go': () => editor.answerUnlock(true), 'unlock-stay': () => editor.answerUnlock(false),
      'leave-go': () => editor.answerLeave(true), 'leave-stay': () => editor.answerLeave(false),
      'text-prev': () => editor.show(editor.slideOn() - 1), 'text-next': () => editor.show(editor.slideOn() + 1),
      undo: () => editor.undo(), redo: () => editor.redo(), retry: () => editor.retry(), keep: () => editor.keepMine(), use: () => editor.useTheirs(),
    };
    calls[act]?.();
  }, { signal });

  view.addEventListener('input', (ev) => {
    const name = ev.target.dataset?.field;
    if (!name) return;
    if (ev.target.dataset.one && /[\r\n]/.test(ev.target.value)) ev.target.value = ev.target.value.replace(/\s*[\r\n]+\s*/g, ' '); // a line stays one line (a paste with a line break)
    const slide = SLIDE_FIELD.exec(name);
    if (slide) editor.type.field(Number(slide[1]), slide[2], ev.target.value);
    else if (name === 'caption') editor.type.caption(ev.target.value);
    else if (name === 'hashtags') editor.type.tags(ev.target.value);
  }, { signal });

  view.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' && ev.target.dataset?.one) ev.preventDefault(); }, { signal });

  view.addEventListener('focusout', (ev) => {
    if (redrawing || !ev.target.dataset?.field) return;
    editor.blur();
  }, { signal });

  view.addEventListener('cancel', (ev) => {
    if (ev.target.id !== 'pic-edit-dialog') return;
    ev.preventDefault();
    const ask = editor.view().ask;
    if (ask === 'unlock') editor.answerUnlock(false);
    else if (ask === 'leave') editor.answerLeave(false);
  }, { capture: true, signal });

  doc.addEventListener('keydown', (ev) => {
    if (!(ev.ctrlKey || ev.metaKey) || ev.altKey) return;
    if (ev.target?.isContentEditable || ev.target?.closest?.(EDITABLE)) return;
    if (doc.querySelector('dialog[open]')) return;
    const key = String(ev.key).toLowerCase();
    if (key === 'z' && !ev.shiftKey) { ev.preventDefault(); editor.undo(); }
    else if (key === 'y' || (key === 'z' && ev.shiftKey)) { ev.preventDefault(); editor.redo(); }
  }, { signal });

  // A hidden tab or a closing page saves what waits and writes the drafts now (no waiting for the quiet).
  doc.addEventListener('visibilitychange', () => { if (doc.visibilityState === 'hidden') editor.flush(); }, { signal });
  win.addEventListener('pagehide', () => editor.flush(), { signal });

  return Object.freeze({ quiet(fn) { redrawing = true; try { fn(); } finally { redrawing = false; } } });
}
