// Plays only some of his words, once, in the page's own player: the ones he chose, the ones under a file of his, or what the
// last change touched. Cut words are skipped and a faster part plays faster, as everywhere (play.model.js). Pure but for the
// player it is given.
import { playSpans } from './play.model.js';

/** The kept stretches of the video between two seconds of his recording. */
export const within = (spans, { from, to }) => spans.map((s) => ({ ...s, from: Math.max(s.from, from), to: Math.min(s.to, to) })).filter((s) => s.to > s.from);

/** The stretch with `s` more seconds of the video before and after it; what is cut there is stepped over. */
export function widened(spans, { from, to }, s) {
  const grow = (list, start, end) => list.reduce(({ at, left }, x) => {
    const room = Math.abs(end(x) - start(x));
    return left <= 0 ? { at, left } : { at: start(x) + Math.sign(end(x) - start(x)) * Math.min(room, left), left: left - room };
  }, { at: null, left: s }).at;
  const before = grow(within(spans, { from: 0, to: from }).reverse(), (x) => x.to, (x) => x.from);
  const after = grow(within(spans, { from: to, to: Infinity }), (x) => x.from, (x) => x.to);
  return { from: before ?? from, to: after ?? to };
}

/** state() -> { doc, clock }; player: { ready(): there is a video on the page, play(), stop(), seek(t), paused() }; changed(): another stretch plays, or none. */
export function createPlayOnly({ state, player, changed = () => {} }) {
  let only = null; // { key, from, to } in seconds of his recording
  const set = (next) => { const was = only?.key; only = next; if (was !== next?.key) changed(); };
  return Object.freeze({
    /** Which stretch plays now, by the name `start` gave it; null when it is not one of these. */
    key: () => only?.key ?? null,
    /** Can anything be played now? While the preview of several takes is made there is no video on the page. */
    can: () => player.ready(),
    /** `beside`: seconds of the video heard before and after these words too. */
    start(key, { fromWord, toWord }, { beside = 0 } = {}) {
      if (!player.ready()) return;
      const { doc, clock } = state();
      const range = { from: doc.words[fromWord].start, to: doc.words[toWord].end };
      player.stop();
      set({ key, ...(beside ? widened(playSpans(doc, clock.pace), range, beside) : range) });
      player.seek(only.from);
      player.play();
    },
    /** What the player plays, for createPlayer's `spans`; null: the whole video. */
    spans: () => (only ? within(playSpans(state().doc, state().clock.pace), only) : null),
    /** The player says that it started or stopped. The stop that `start` made itself can be told after its play began. */
    playing(on) { if (!on && only && player.paused()) set(null); },
    /** He pressed Play or a place of the recording: the whole video is his again. */
    release: () => set(null),
  });
}
