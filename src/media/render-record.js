// What a render files about his captions and his effects for Check, in seconds of the video. Pure. render.js writes it into timings_json;
// src/qc/caption-times.js, src/qc/caption-clearance.js, src/critic/captions.js and src/qc/effects-missing.js read it.
const r2 = (s) => Math.round(s * 100) / 100;
const JOINED = 0.15; // s: two stretches this close are one

/** Stretches in order, the ones that touch made one: [[from, to]]. */
export function joinedSpans(spans) {
  return [...spans].sort((a, b) => a[0] - b[0]).reduce((out, [from, to]) => {
    const last = out.at(-1);
    return last && from - last[1] <= JOINED ? [...out.slice(0, -1), [last[0], Math.max(last[1], to)]] : [...out, [from, to]];
  }, []).map(([from, to]) => [r2(from), r2(to)]);
}

/**
 * The captions as burned in: { shown: [[from, to, text]], off: [[from, to]] }, `off` where he hid the caption of a sentence himself.
 * cues: [{ start, end, text }]; onScreen: per point { changed: [{ start, end, words }] } or null (src/edit/captions.js onScreenWords).
 * byHand: he made the whole list of captions himself, so a long one or an empty stretch is his choice: nothing is filed.
 */
export function captionTimes(cues, onScreen, { byHand = false } = {}) {
  if (byHand || !cues.length) return null;
  const off = (onScreen ?? []).flatMap((point) => (point?.changed ?? []).filter((c) => !c.words.length).map((c) => [c.start, c.end]));
  return { shown: cues.map((c) => [r2(c.start), r2(c.end), c.text]), off: joinedSpans(off) };
}

/** When a caption stands over his face: found: [{ index }] of `cues` (render.js: measured boxes that cross the measured face). */
export const overFaceTimes = (found, cues) => joinedSpans(found.map(({ index }) => cues[index]).filter(Boolean).map((c) => [c.start, c.end]));

/** Each note of an effect with the second its words are said at; none when they are not in the video. words: wordsOnVideo(). */
export function notesInTime(notes, effects, words) {
  return notes.map((note) => {
    const anchor = effects.find((e) => e.id === note.id)?.anchor;
    const said = anchor && words.find((w) => w.takeId === anchor.takeId && w.sceneId === anchor.sceneId && w.index >= anchor.firstWord && w.index <= anchor.lastWord);
    return said ? { ...note, at: r2(said.start) } : note;
  });
}
