// Plays only some of his words, once, in the page's own player: the ones he chose, the ones under a file of his, or what the
// last change touched. Cut words are skipped and a faster part plays faster, as everywhere (play.model.js). Pure but for the
// player it is given.
import { playSpans } from './play.model.js';

/** The kept stretches of the video between two seconds of his recording. */
export const within = (spans, { from, to }) => spans.map((s) => ({ ...s, from: Math.max(s.from, from), to: Math.min(s.to, to) })).filter((s) => s.to > s.from);

/** state() -> { doc, clock }; player: { play(), stop(), seek(t), paused() }; changed(): another stretch plays, or none. */
export function createPlayOnly({ state, player, changed = () => {} }) {
  let only = null; // { key, from, to } in seconds of his recording
  const set = (next) => { const was = only?.key; only = next; if (was !== next?.key) changed(); };
  return Object.freeze({
    /** Which stretch plays now, by the name `start` gave it; null when it is not one of these. */
    key: () => only?.key ?? null,
    start(key, { fromWord, toWord }) {
      const { words } = state().doc;
      player.stop();
      set({ key, from: words[fromWord].start, to: words[toWord].end });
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
