// The heard words that are spelled right on the Edit screen: the wiring. Browser only. Two short lists over his words (words.view.js): what the app corrected,
// each with its way back, and a walk through what he should listen to, by the keyboard alone: Enter goes on, Tab plays the word again, Esc stops.
//   createWords({ root, state(), send(commands, after, refused), fine(key), only, black(), draw(), drawAll(), signal }) -> { draw, corrected, strip, marked, black, unsaved, click, key }
// state(): { s, doc, clock }; send: one step, one Undo; fine(key): "It is right" is kept by the server and the lists are read again; only: play.only.js; black(): the
// first edit has the black button now; draw(): the text; drawAll(): the text and the head.
import { WORDS as W } from '../../strings/en.words.js';
import { fmt } from '../../strings/en.js';
import { enterDoes, isQuiet, morePlaces, nextCheck, sameCheck, spotOf } from './words.model.js';
import { clockText, lineTime } from './clock.model.js';
import { fixedView, lineView, moreView, walkView } from './words.view.js';

const BESIDE = 0.5; // s heard before and after the word

export function createWords({ root, state, send, fine, only, black = () => false, draw, drawAll, signal }) {
  const $ = (sel) => root.querySelector(sel);
  let last = null; // the sentence whose caption he saved last
  let open = null; // 'fixed' | 'walk'
  let walk = null; // { now (the check), n, typed, error }
  let done = false; // the walk came to its end
  let busy = false;
  let drawn = { slot: null, markup: '' };

  const lists = () => { const { s, doc } = state(); return doc && !isQuiet(s) ? doc.look : { changed: [], checks: [] }; };
  const places = () => (last && !state().s.draft.stale ? morePlaces(state().s.captionLines, last) : null);
  const tell = (text) => { const line = $('#e-cssay'); if (line) line.textContent = text; };
  const lineOf = (id) => state().doc.lines.find((l) => l.id === id);
  const focusLine = (id) => { const k = lineOf(id)?.k; if (k !== undefined) $(`.ln[data-line="${k}"] [data-goline]`)?.focus({ preventScroll: true }); };
  const timeOf = (id) => { const { doc, clock } = state(); return clockText(lineTime(doc, clock, lineOf(id))); };
  const focus = (sel) => $(sel)?.focus({ preventScroll: true });

  // ---- drawing ----
  function markup() {
    const { changed, checks } = lists();
    if (open === 'fixed' && !changed.length) open = null;
    if (open === 'walk') return String(walkView({ check: walk.now, n: walk.n, of: walk.n + Math.max(0, checks.length - 1), can: only.can(), main: !black(), more: places(), error: walk.error }));
    const line = lineView({ fixed: changed.length, checks: checks.length, open, done });
    return String(open === 'fixed' ? [line, fixedView({ rows: changed.map((c, n) => ({ ...c, n, time: timeOf(c.lineId) })), can: only.can() })].join('') : line);
  }
  /** The field keeps what he typed and the caret when the same word is drawn again. */
  function drawLists() {
    const slot = $('#e-words');
    if (!slot || signal.aborted) return;
    const next = markup();
    if (slot === drawn.slot && next === drawn.markup) return;
    const field = $('#e-wd-text');
    const had = slot.contains(document.activeElement) ? document.activeElement : null;
    const [caret, press] = [had === field && field ? [field.selectionStart, field.selectionEnd] : null, had?.dataset.words];
    slot.innerHTML = next;
    drawn = { slot, markup: next };
    const now = walk && $('#e-wd-text');
    if (now && walk.typed !== null) now.value = walk.typed;
    if (now && caret) { now.focus({ preventScroll: true }); now.setSelectionRange(...caret); } else if (press) focus(`[data-words="${press}"]`);
    label();
  }
  /** The black button says what Enter does. */
  function label() {
    const button = $('#e-words [data-words="next"]');
    if (button && walk) button.textContent = enterDoes(walk.now, walk.typed) === 'right' ? W.right : W.save;
  }
  const redraw = () => { drawLists(); drawAll(); };
  const shut = () => { open = null; walk = null; only.release(); };

  // ---- the walk ----
  const play = (at, key) => { if (only.can()) only.start(key, at, { beside: BESIDE }); };
  /** Stands at a word: its sentence in the field, the word chosen, and played. */
  function stand(now, n) {
    walk = { now, n, typed: null, error: '' };
    open = 'walk';
    redraw();
    const field = $('#e-wd-text');
    if (field) { field.focus({ preventScroll: true }); field.setSelectionRange(...spotOf(now)); }
    $('#e-words')?.scrollIntoView({ block: 'nearest' });
    play(now, 'check');
  }
  function start() {
    done = false; last = null;
    const first = nextCheck(lists().checks, null);
    if (first) stand(first, 1);
  }
  function go() {
    const next = nextCheck(lists().checks, walk.now);
    if (next) return stand(next, walk.n + 1);
    shut();
    done = true;
    redraw();
    focus('#e-wd-done');
    tell(W.done);
    return undefined;
  }
  function stop() { shut(); redraw(); focus('[data-words="walk"]'); }
  const failed = (why) => { if (walk) walk = { ...walk, error: fmt(W.saveFailed, { why }) }; drawLists(); return true; };

  /** Enter: the word is right as it stands, or the sentence is saved as he wrote it; then the next word. */
  async function answer(text = walk?.typed) {
    if (busy || !walk) return;
    const { now, n } = walk;
    const what = enterDoes(now, text);
    if (what === 'empty') { failed(W.empty); return; }
    busy = true;
    let kept = false;
    try {
      if (what === 'save') await send([{ type: 'caption.line', lineId: now.lineId, text }], () => { kept = true; last = now.lineId; }, failed);
      if (what === 'right' || (kept && sameCheck(lists().checks, now))) { await fine(now.key); kept = true; } // he looked at it: it is not asked again
    } catch (err) { failed(err.message); kept = false; } finally { busy = false; }
    if (kept && walk?.n === n && !signal.aborted) go(); else drawLists();
  }

  // ---- the list of what the app corrected ----
  function putBack(n) {
    const row = lists().changed[n];
    if (!row || busy) return;
    busy = true;
    Promise.resolve(send([{ type: 'caption.line', lineId: row.lineId, text: row.back }], () => { tell(fmt(W.isBack, row)); })).finally(() => {
      busy = false;
      if (signal.aborted) return;
      drawLists();
      const left = lists().changed.length;
      if (document.activeElement === document.body) focus(left ? `[data-words="back:${Math.min(n, left - 1)}"]` : '[data-words="walk"]');
    });
  }
  function more() {
    const [id, found] = [last, places()];
    if (!found || busy) return;
    busy = true;
    Promise.resolve(send(found.commands, () => { last = null; tell(found.said); })).finally(() => {
      busy = false;
      if (signal.aborted) return;
      if (open !== 'walk') { focusLine(id); return; }
      if (sameCheck(lists().checks, walk.now)) { drawLists(); focus('#e-wd-text'); } else { walk = { ...walk, n: walk.n - 1 }; go(); } // the word he stands at was one of them
    });
  }

  root.addEventListener('input', (ev) => { if (walk && ev.target?.id === 'e-wd-text') { walk = { ...walk, typed: ev.target.value }; label(); } }, { signal });

  const DO = Object.freeze({
    fixed: () => { done = false; open = open === 'fixed' ? null : 'fixed'; redraw(); focus(open ? '#e-wd-title' : '[data-words="fixed"]'); },
    close: () => { shut(); redraw(); focus('[data-words="fixed"]'); },
    walk: start,
    stop,
    next: () => answer(),
    again: () => { play(walk.now, 'check'); focus('#e-wd-text'); },
    offer: (i) => answer(walk.now.offers[i].text),
    play: (n) => { const row = lists().changed[n]; if (row) play(row, `fixed ${n}`); },
    back: (n) => putBack(Number(n)),
    more,
    leave: () => { const id = last; last = null; if (open === 'walk') { drawLists(); focus('#e-wd-text'); } else { draw(); focusLine(id); } },
  });

  return Object.freeze({
    draw() {
      const now = open === 'walk' && !busy ? sameCheck(lists().checks, walk.now) : null;
      if (now) walk = { ...walk, now };
      else if (open === 'walk' && !busy) shut(); // Undo, Reset or another screen: the word is not asked any more
      drawLists();
    },
    click(d) {
      if (!d.words) { done = false; return false; }
      const [what, which] = d.words.split(':');
      DO[what]?.(which);
      return true;
    },
    key(ev) {
      if (open === 'fixed' && ev.key === 'Escape' && ev.target?.closest?.('#e-words')) { ev.preventDefault(); DO.close(); return true; }
      if (open !== 'walk') return false;
      if (ev.key === 'Escape') { ev.preventDefault(); stop(); return true; }
      if (ev.target?.id !== 'e-wd-text' || ev.shiftKey || ev.ctrlKey || ev.metaKey) return false;
      const act = { Enter: () => !ev.repeat && answer(), Tab: () => play(walk.now, 'check'), ArrowDown: walk.now.offers.length ? () => take(ev.target) : null }[ev.key];
      if (!act) return false;
      ev.preventDefault();
      act();
      return true;
    },
    /** He saved the caption of this sentence. */
    corrected(lineId) { last = lineId; },
    /** What stands under a sentence: { k, markup }, or null. The walk shows it itself. */
    strip() {
      const found = open === 'walk' ? null : places();
      const line = found && lineOf(last);
      return line ? { k: line.k, markup: String(moreView(found)) } : null;
    },
    /** The word he is asked about, marked in the text. */
    marked: () => (open === 'walk' ? Array.from({ length: walk.now.toWord - walk.now.fromWord + 1 }, (_, i) => walk.now.fromWord + i) : []),
    /** The walk has the black button. */
    black: () => open === 'walk',
    unsaved: () => (walk && enterDoes(walk.now, walk.typed) === 'save' ? 1 : 0),
  });

  /** The other reading comes into the field, to be read before Enter. */
  function take(field) {
    const { now, typed } = walk;
    const all = now.offers.map((o) => o.text);
    walk = { ...walk, typed: all[(all.indexOf(typed) + 1) % all.length], error: '' };
    field.value = walk.typed;
    label();
  }
}
