// The word that is spoken while Play runs on Edit: it is marked in his text, and the text follows when the word leaves the window. Browser only, but for spokenAt.
import { bringInSight } from './in-sight.js';

const FIELD = 'input, textarea, select, [contenteditable]';

/** The word heard at second `t` of the video: the last one that has begun, null before the first. */
export const spokenAt = ({ starts }, t) => starts.reduce((best, at, i) => (at !== null && at <= t + 1e-3 && (best === null || at > starts[best]) ? i : best), null);

/** select(css): the first such element of the page or null; state() -> { doc, clock }; busy(): something else than his video is heard. */
export function createSpoken({ select, win, state, busy = () => false }) {
  let word = null; // the one that is marked
  let last = null; // the second of the video it was last asked for
  let on = false; // it plays
  let left = null; // where the page stood at the last look; somewhere else: he moved it himself. null: Play was pressed just now
  const el = (i) => (i === null ? null : select(`.tx [data-w="${i}"]`));

  function inSight(node) {
    const [box, own, line] = [node.getBoundingClientRect(), win.getComputedStyle(node), win.getComputedStyle(node.closest('.ln'))];
    const px = (value) => parseFloat(value) || 0;
    return box.top >= Math.max(px(own.scrollMarginTop), px(line.scrollMarginTop)) && box.bottom <= win.innerHeight - px(own.scrollMarginBottom);
  }
  /** He scrolled: the page is his until the word is in his window again. */
  function follow() {
    const node = el(word);
    if (!node || win.document?.activeElement?.matches?.(FIELD)) return;
    const seen = inSight(node);
    if (!seen && left !== null && Math.abs(win.scrollY - left) > 1) return;
    if (!seen) bringInSight(select, win, { k: state().doc.words[word].line, word });
    left = win.scrollY;
  }
  function mark(next) {
    if (next === word) return;
    el(word)?.classList.remove('now');
    word = next;
    el(word)?.classList.add('now');
    if (on && word !== null) follow();
  }

  return Object.freeze({
    /** The player stands at second `t` of the video. */
    at(t) { last = t; mark(busy() ? null : spokenAt(state().clock, t)); },
    /** The text is drawn again, or his cuts moved the times. */
    drawn() {
      if (last === null) return;
      mark(busy() ? null : spokenAt(state().clock, last));
      el(word)?.classList.add('now');
    },
    playing(now) { if (now) left = null; on = now; },
  });
}
