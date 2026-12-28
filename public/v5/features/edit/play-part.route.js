// "Play a part" and "Play what changed" on the Edit screen: the wiring. A part goes from one sentence to another (two presses on the text) and plays in the
// player under his video with the real cuts (play.only.js); the last change plays with a second of the video before and after it. Browser only.
import { fmt } from '../../strings/en.js';
import { PART as P } from '../../strings/en.part.js';
import { quoteOf } from './changes.model.js';
import { clockText, insertSpan } from './clock.model.js';
import { partView } from './play-part.view.js';

export const BESIDE = 1; // s heard before and after a changed place
const KEY = 'part';
const NONE = Object.freeze({ first: null, last: null });

/** state() -> { doc, clock }; only: play.only.js; touched(): the words of the last change, or null; beside(): what else stands in its row; onOpen(): the panels beside the words close; onMarks(): the words are drawn anew. */
export function createPlayPart({ root, state, only, stopPlay, touched, beside = () => '', onOpen = () => {}, onMarks = () => {}, signal, win = globalThis }) {
  const $ = (sel) => root.querySelector(sel);
  let at = null; // null: no part; else the numbers of its first and last sentence, as far as he pressed them
  let say = '';
  let drawn = { slot: null, markup: '' };

  const phase = () => (!at ? 'idle' : at.first === null ? 'first' : at.last === null ? 'last' : 'chosen');
  const heard = (k) => state().doc?.lines[k]?.words.some((i) => typeof state().clock.starts[i] === 'number') === true;
  const span = (a, b) => { const { lines } = state().doc; return { fromWord: lines[Math.min(a, b)].words[0], toWord: lines[Math.max(a, b)].words.at(-1) }; };
  /** The chosen part as words, or null: also when a later change took all of it out. */
  const words = () => (phase() === 'chosen' && [at.first, at.last].every((k) => state().doc.lines[k]) ? span(at.first, at.last) : null);
  const tell = (text) => { say = text; win.setTimeout(() => { const line = $('#e-partsay'); if (line && !signal?.aborted) line.textContent = text; }, 30); };

  function draw() {
    const slot = $('#e-part');
    if (!slot || !state().doc) return;
    if (!only.can()) forget(); // no video on the page now: nothing here can be played
    const part = words();
    const time = part && insertSpan(state().doc, state().clock, part);
    if (phase() === 'chosen' && !time) at = null; // nothing of it is in the video any more
    const markup = !only.can() ? '' : String(partView({ phase: phase(), say, playing: only.key() === KEY, changed: Boolean(touched()), beside: beside(),
      time: time && { from: clockText(time.from), to: clockText(time.to), s: Math.max(1, Math.round(time.to - time.from)) } }));
    if (slot === drawn.slot && markup === drawn.markup) return;
    const had = slot.contains?.(win.document?.activeElement) === true;
    slot.innerHTML = markup;
    drawn = { slot, markup };
    if (had) slot.querySelector('button')?.focus({ preventScroll: true });
  }
  const set = (next) => { at = next; $('.edit-page')?.classList?.toggle('partpick', phase() === 'first' || phase() === 'last'); onMarks(); draw(); };

  function pick(k) {
    if (!heard(k)) { tell(P.out); draw(); return; }
    if (at.first === null) { tell(fmt(P.last, { quote: quoteOf(state().doc, k) })); set({ first: k, last: null }); return; }
    set({ ...at, last: k });
    tell($('#e-part .epart-say')?.textContent ?? '');
    $('#e-part [data-part="play"]')?.focus?.({ preventScroll: true });
  }
  function close() {
    if (!at) return;
    if (only.key() === KEY) { stopPlay(); only.release(); }
    set(null);
  }
  /** The words have other numbers now: the part he chose is no more. The screen draws itself after this. */
  function forget() { at = null; $('.edit-page')?.classList?.toggle('partpick', false); }
  const DO = Object.freeze({
    pick: () => { onOpen(); tell(P.first); set(NONE); },
    clear: close,
    play: () => { if (only.key() === KEY) { stopPlay(); only.release(); } else if (words()) only.start(KEY, words()); draw(); },
    changed: () => { if (touched()) only.start('changed', touched(), { beside: BESIDE }); },
  });

  return Object.freeze({
    draw, close, forget, words,
    /** A press of these buttons, or on a sentence while he chooses one: true when it was used. */
    click(d) {
      if (d.part) { DO[d.part]?.(); return true; }
      if (phase() !== 'first' && phase() !== 'last') return false;
      if (!('w' in d) && !('goline' in d)) return false;
      pick('w' in d ? state().doc.words[Number(d.w)]?.line : Number(d.goline));
      return true;
    },
    key(ev) { if (!at || ev.key !== 'Escape') return false; ev.preventDefault(); close(); $('#e-part [data-part="pick"]')?.focus?.({ preventScroll: true }); return true; },
    /** The words of the part stand marked in the text. */
    marked() {
      const part = words() ?? (phase() === 'last' ? span(at.first, at.first) : null);
      return part ? Array.from({ length: part.toWord - part.fromWord + 1 }, (_, n) => part.fromWord + n) : [];
    },
  });
}
