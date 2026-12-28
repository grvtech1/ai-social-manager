// Cutting at his pace: a press on a word, Shift+click, a drag, Shift+Arrow, and Delete or Backspace take what he chose out of the video or put it back. One press is
// one step, so one Undo takes it back. The strip under his sentence (selection.view.js) carries the bar over the chosen words, the one question there is, and why
// something could not be done: it stays in the window (css: sticky). Browser only.
//   createCut({ root, id, state(), set(patch), send(step), blocked(), draw(), files(), captionOf(k), shots(step), bar(), picking(word), ranged(), signal }) ->
//     { rows, marked, strip, select, word, bar, answer, escape, key, say }
// state(): { doc, ui, folded }; folded: what is out stands behind one row, not in the text (a first edit). send(step): saved as one change, shown at once.
import { CUT } from '../../strings/en.cut.js';
import { visibleLines } from './doc.model.js';
import { isOut, rangeCommand, stepOf, toggleWord, wordsIn } from './cut.model.js';
import { selectionOf, stepLines, stepRange } from './selection.model.js';
import { alongText, alongView, lostView, saidView, selectionBarView, stripView } from './selection.view.js';
import { createPointerSelect } from './pointer-select.js';

const WAY = Object.freeze({ ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 });
const PANELS = '#e-fx, #e-ov, #e-cs, #e-changes, #e-ask';

/** The sentence an element stands in, or whose tools it is one of; null outside the text. */
export function sentenceAt(el) {
  let row = el?.closest?.('.tx > *');
  while (row && !row.matches?.('.ln')) row = row.previousElementSibling;
  return row ? Number(row.dataset.line) : null;
}

export function createCut({ root, id, state, set, send, blocked, draw, files, captionOf, shots, bar, picking, ranged, signal }) {
  const $ = (sel) => root.querySelector(sel);
  const button = (i) => $(`[data-w="${i}"]`);
  const focus = (i) => button(i)?.focus({ preventScroll: true });
  let pressed = null; // the word of the last click; null: it was on the strip

  /** The sentences whose words stand on the page: nothing he does not see is ever chosen, or cut. */
  const rows = () => { const { doc, ui, folded } = state(); return visibleLines(doc, ui.tab).filter((l) => l.kind === 'kept' || l.missed === 'open' || (l.kind === 'dropped' && !folded)); };
  const seen = () => { const on = new Set(rows()); return (line) => on.has(line); };
  const chosen = (range = state().ui.range) => (range ? selectionOf(state().doc, range, seen()) : null);

  // ---- one press ----
  /**
   * The word the focus goes to: `self` while it stands there (`held`: he pressed that one, so the focus is on it), else the next word of the video after the
   * step's (dir -1: the one before them).
   */
  function land(step, { dir = 1, self = null, held = false }) {
    const { doc, ui } = state();
    const on = seen();
    const there = (i) => on(doc.lines[doc.words[i].line]) && !doc.words[i].est && !doc.words[i].unheard;
    const [first, last] = [step.changed[0], step.changed.at(-1)];
    const [before, after] = [doc.words.slice(0, first).map((w) => w.i).reverse(), doc.words.slice(last + 1).map((w) => w.i)];
    const next = [...(dir > 0 ? after : before), ...(dir > 0 ? before : after)].find((i) => there(i) && !isOut(doc, i));
    const stays = self !== null && there(self);
    const to = stays ? self : next;
    if (to === undefined || (stays && held)) return;
    if (!rows().some((l) => l.k === ui.focusLine)) { set({ focusLine: doc.words[to].line }); draw(); }
    focus(to);
  }
  function go(step, at) {
    const { range } = state().ui;
    set({ range: null, offer: null, said: null });
    const sent = send(step);
    if (!sent) { set({ range }); draw(); return undefined; } // it could not be sent at all: the words stay chosen
    land(step, at);
    // the answer draws the text again: what he does meanwhile stays, a focus that was lost comes back
    return sent.then(() => { if (!signal.aborted && globalThis.document.activeElement === globalThis.document.body) land(step, at); });
  }
  /** Cuts or puts back. Something of his that would go along is named first, and asked. */
  function take(step, at) {
    if (blocked()) return undefined;
    const things = step ? alongText(step, { files: files(), captionOf, shots: shots(step) }) : '';
    if (step && !things) return go(step, at);
    if (step) set({ said: null, offer: { step, things, at, k: state().doc.words[step.changed.at(-1)].line } });
    draw();
    if (step) $('[data-offer="drop"]')?.focus({ preventScroll: true });
    return undefined;
  }

  function select(range) {
    set({ range, anchor: range?.from ?? state().ui.anchor, offer: null, said: null });
    draw();
    if (range) focus(range.to);
    ranged();
  }
  /** Chosen with a key: the far end comes into the window. */
  const selectAt = (range) => { select(range); button(range.to)?.scrollIntoView?.({ block: 'nearest' }); };

  /**
   * A press on word i. Shift: everything from the word he pressed last to this one becomes what that one is now. `count`: how many clicks came
   * in a row at this place: after a press on the strip the words have moved under his pointer, and its second click is not meant for them.
   */
  function word(i, shift, count = 1) {
    if (count > 1 && pressed !== i) return undefined;
    pressed = i;
    const picked = picking(i);
    if (picked) return select(picked);
    const { doc, ui } = state();
    const from = shift ? ui.anchor : null;
    set({ range: null, offer: null, said: null, focusLine: doc.words[i]?.line ?? ui.focusLine, anchor: from ?? i });
    return take(from === null ? toggleWord(doc, i) : rangeCommand(doc, from, i, seen()), { self: i, held: true });
  }
  /** The bar: what it says is done to the chosen words, or they are let go. */
  function pressBar(what) {
    pressed = null;
    const { range } = state().ui;
    const step = what === 'apply' ? chosen()?.step : null;
    if (step) return take(step, { self: step.out ? null : range.to });
    set({ range: null });
    draw();
    if (range) focus(range.to);
    return undefined;
  }
  /** The question: yes, or the words stay (and stay chosen). */
  function answer(what) {
    pressed = null;
    const { offer } = state().ui;
    if (what === 'drop' && offer) return go(offer.step, { ...offer.at, held: false }); // the focus is on the answer, not on the word
    set({ offer: null });
    draw();
    if (offer) focus(offer.at.self ?? offer.step.changed.at(-1));
    return undefined;
  }

  // ---- keys ----
  const wordOf = (ev) => { const w = ev.target.closest?.('[data-w]'); return w ? Number(w.dataset.w) : null; };
  function remove(ev, dir) {
    const { doc, ui } = state();
    const at = wordOf(ev);
    const range = ui.range ?? (at === null ? null : { from: at, to: at });
    if (!range) return false;
    ev.preventDefault();
    if (ev.repeat) return true; // a held key cuts once
    const step = stepOf(doc, wordsIn(doc, range, seen()), true);
    if (step) take(step, { dir }); else say(CUT.already, { k: doc.words[range.to].line });
    return true;
  }
  function stretch(ev) {
    const { doc, ui } = state();
    const at = wordOf(ev);
    const dir = WAY[ev.key];
    const start = ui.range ?? (at === null ? null : { from: at, to: at });
    const byLine = ev.key === 'ArrowDown' || ev.key === 'ArrowUp';
    if (ev.target.closest?.(PANELS) || (!byLine && !start)) return false;
    const moved = byLine ? stepLines(doc, ui.range, dir, at === null ? ui.focusLine : doc.words[at].line, seen()) : stepRange(doc, start, dir, seen());
    if (!moved) return false;
    ev.preventDefault();
    if (chosen(moved).step) selectAt(moved);
    return true;
  }
  /** Esc: the question or the chosen words go; true when there was one. */
  function escape() {
    const { ui } = state();
    if (!ui.offer && !ui.range) return false;
    dragging.cancel();
    if (ui.offer) answer('cancel'); else select(null);
    return true;
  }
  /** Shift+Arrow chooses, Delete and Backspace cut: true when the key was one of these. */
  function key(ev) {
    if (ev.shiftKey && WAY[ev.key]) return stretch(ev);
    if (ev.key === 'Delete' || ev.key === 'Backspace') return remove(ev, ev.key === 'Delete' ? 1 : -1);
    return false;
  }

  const dragging = createPointerSelect({
    root,
    onMove(range) {
      for (const w of root.querySelectorAll?.('.tx .w.sel') ?? []) w.classList.remove('sel');
      for (const i of chosen(range).words) (button(i) ?? $(`.tx [data-line="${state().doc.words[i].line}"] .miss`))?.classList.add('sel'); // speech nobody understood is no button
    },
    onDone: (range) => select(chosen(range).step ? range : null),
    signal,
  });

  // ---- what is said ----
  /** Why something could not be done, under sentence k, until he does the next thing. act: the way on beside it (selection.view.js saidView). */
  function say(text, { k = state().ui.focusLine, act = null } = {}) {
    set({ said: { text, k, act } });
    draw();
  }
  /** The strip, and the sentence it stands under: { k, markup }; k null: that sentence and every other is off this tab. null: nothing to show. */
  function strip() {
    const { ui } = state();
    const got = ui.offer ? null : chosen();
    const parts = [ui.said ? saidView(ui.said, id) : '', ui.lost ? lostView(ui.lost) : '', ui.offer ? alongView(ui.offer) : got ? selectionBarView(got, bar()) : ''].filter((x) => String(x));
    if (!parts.length) return null;
    const want = ui.offer?.k ?? (got?.step ? got.line : (ui.said ?? ui.lost).k) ?? 0;
    const on = rows().map((l) => l.k);
    return { k: on.findLast((k) => k <= want) ?? on[0] ?? null, markup: String(stripView(parts)) };
  }

  return Object.freeze({
    rows, strip, select, word, bar: pressBar, answer, escape, key, say,
    /** The words that are marked: the ones the question is about, or the chosen ones; null when it is neither. */
    marked: () => state().ui.offer?.step.changed ?? chosen()?.words ?? null,
  });
}
