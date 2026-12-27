// App v5 P1D (PR D4): draws the Make screen into its slots. A slot is written only when its markup changed (a poll never
// flickers the frames); the focus and the sideways scroll of the shot row and the looks row survive a redraw.
import { html } from '../../core/html.js';
import { STRINGS } from '../../strings/en.js';
import { selectedLine } from './shot.model.js';
import { makeTopView, headView, orView } from './make.view.js';
import { boardView } from './board.view.js';
import { looksBarView } from './looks-bar.view.js';
import { detailView } from './detail.view.js';
import { stateView, bandsView } from './states.view.js';
import { playView } from './play.view.js';
import { voiceWordsView } from './voice-words.view.js';
import { withRecapture } from './recapture.model.js';
import { startView } from './start.view.js';
import { listKey, triesFootView, triesHeadView, triesListView } from './tries.view.js';
import { DIALOG, footView, formView, headView as fileHeadView, seeView } from './line-file.view.js';

const M = STRINGS.make;
const SHELL = String(html`<div class="wrap make-page"><div id="mk-top"></div><div id="mk-head"></div><div id="mk-bands"></div><div id="mk-start"></div><div id="mk-or"></div><div id="mk-looks"></div><div id="mk-board"></div><div id="mk-tries-head"></div><div id="mk-tries-list"></div><div id="mk-tries-foot"></div><div id="mk-words"></div><div id="mk-sel"></div><p class="mk-keys">${M.keys}</p><div id="mk-play"></div>${DIALOG}</div>`);
const FOCUS_KEYS = ['shot', 'look', 'mode', 'one', 'act', 'undo', 'retry', 'seg', 'shottext', 'vw', 'start', 'startvoice', 'startclips', 'startask', 'lf', 'lfpick', 'lffield', 'tries', 'trypick', 'cw'];
const KEEP_SCROLL = ['.mk-scroll', '.mk-lookrow'];
// When the focused control is gone after a redraw (the note's Undo after it ran), the focus goes to the slot's main control.
const FALLBACK = Object.freeze({ '#mk-start': '#ms-body', '#mk-looks': '[data-mode="mix"]', '#mk-sel': '[data-act="remake"]', '#mk-head': '[data-act="play"]', '#mk-board': '.mk-shot[tabindex="0"]', '#lf-foot': '[data-lf="send"]' });
const OTHER_SLOTS = ['#mk-bands', '#mk-start', '#mk-or', '#mk-looks', '#mk-board', '#mk-tries-head', '#mk-tries-list', '#mk-tries-foot', '#mk-words', '#mk-sel', '#mk-play'];

/** A selector that finds the same control in the new markup (values escaped), or null. */
export function focusKey(el) {
  if (el?.classList?.contains('mk-lookrow')) return '.mk-lookrow';
  const d = el?.dataset ?? {};
  const k = FOCUS_KEYS.find((x) => x in d);
  return k ? `[data-${k}="${CSS.escape(d[k])}"]` : null;
}

const TYPED = '[data-shottext],[data-vw],[data-lffield="start"],[data-lffield="end"]'; // the boxes he types in ("What the clip shows", the spelling of a word, where his file starts and ends): the text is not in the markup until the next redraw
/** The selection of the box he is typing in, or null for any other control. */
function caretOf(el) {
  return el?.matches?.(TYPED) ? { start: el.selectionStart, end: el.selectionEnd, direction: el.selectionDirection ?? 'none' } : null;
}

/** Writes the markup of a slot. A clip picture already loaded there goes back into the new markup (same address), so a redraw does not blank it. */
function write(slot, markup) {
  const old = markup.includes('mk-vt') ? [...slot.querySelectorAll('video.mk-vt')] : [];
  slot.innerHTML = markup;
  if (!old.length) return;
  for (const fresh of slot.querySelectorAll('video.mk-vt')) {
    const at = old.findIndex((v) => v.getAttribute('src') === fresh.getAttribute('src'));
    if (at >= 0) fresh.replaceWith(...old.splice(at, 1));
  }
}

/** ctx = { state, ui, here(), start (start.flow.js) }. */
export function createDrawer(view, ctx) {
  const drawn = new Map(); // slot -> the markup written last
  const $ = (sel) => view.querySelector(sel);
  /** same: what decides whether the slot is written again (else the markup itself). */
  function into(sel, markup, same = null) {
    const slot = $(sel);
    const text = String(markup);
    if (!slot || drawn.get(sel) === (same ?? text)) return;
    const had = slot.contains(document.activeElement);
    const key = had ? focusKey(document.activeElement) : null;
    const caret = had ? caretOf(document.activeElement) : null; // a box he is typing in keeps its caret through a poll redraw
    const lefts = KEEP_SCROLL.map((s) => slot.querySelector(s)?.scrollLeft ?? 0);
    write(slot, text);
    drawn.set(sel, same ?? text);
    KEEP_SCROLL.forEach((s, i) => { const el = slot.querySelector(s); if (el) el.scrollLeft = lefts[i]; });
    if (!had) return;
    const next = (key && slot.querySelector(key)) || (FALLBACK[sel] && slot.querySelector(FALLBACK[sel]));
    next?.focus({ preventScroll: true });
    if (caret && next?.matches(TYPED)) next.setSelectionRange(caret.start, caret.end, caret.direction);
  }
  function draw() {
    const { ui } = ctx;
    if (!ctx.here() || !ctx.state) return;
    const state = withRecapture(ctx.state, ui.recapture); // shots Next: Check found without their page show as failed
    const other = stateView(state);
    into('#mk-top', makeTopView(state));
    if (other) { into('#mk-head', other); OTHER_SLOTS.forEach((s) => into(s, '')); return; }
    const line = selectedLine(state, ui.selected);
    const start = ctx.start.state();
    into('#mk-head', headView(state, { ...ui, detail: start.data.detail ?? start.peek?.detail ?? null, panelOpen: Boolean(start.open) }));
    into('#mk-bands', bandsView(state, ui));
    into('#mk-start', startView(start, state));
    into('#mk-or', orView(state, ui));
    into('#mk-looks', looksBarView(state, ui));
    into('#mk-board', boardView(state, { selected: line?.lineId ?? null, peaks: ui.peaks, busy: ui.busy, words: ui.vw }));
    into('#mk-tries-head', triesHeadView(state, ui.tries));
    const triesList = String(triesListView(state, ui.tries));
    into('#mk-tries-list', triesList, listKey(triesList));
    into('#mk-tries-foot', triesFootView(state, ui.tries));
    into('#mk-words', voiceWordsView(ui.vw));
    into('#mk-sel', detailView(state, line, ui));
    into('#mk-play', ui.playOpen ? playView(state, { index: ui.playIndex, t: ui.playMarkT, playing: ui.playing }) : '');
    $('.mk-tl')?.classList.toggle('playing', ui.playOpen);
    into('#lf-head', fileHeadView(state.lines.find((l) => l.lineId === ui.file?.lineId), ui.file));
    into('#lf-see', seeView(ui.file));
    into('#lf-form', formView(ui.file));
    into('#lf-foot', footView(ui.file));
  }
  function mountShell() {
    view.innerHTML = SHELL;
    drawn.clear();
  }
  return Object.freeze({ draw, mountShell });
}
