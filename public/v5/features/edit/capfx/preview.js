// The moving caption looks on the app's screens: the same parts the video's caption file is written from (index.js), for the captions the page
// works out (cap.cues.js) and at the place the video's own rule gives (cap.sample.js captionSpot). Pure; widths and places come in.
import { linesOf } from '../cap.cues.js';
import { blockOf, captionParts, fxLook, lookSize } from './index.js';
import { breakWidth } from './layout.js';
import { LEAD } from './look.paper.js';
import { frameAt } from './write-svg.js';

const DEVANAGARI = /[ऀ-ॿ꣠-ꣿ]/; // as the render's (src/media/fonts.js): these letters join, so widths cannot be summed
const RESTED = 0.3; // seconds into a caption at which nothing of it moves any more

export const hasHindiLetters = (texts) => texts.some((text) => DEVANAGARI.test(String(text ?? '')));
/** Every text the captions of this video are made from, as the package says them: his hand-made list, else the script with the sentences whose caption
 *  he changed or hid; and what he typed over one. */
export function captionTexts(pkg) {
  const set = pkg?.editSettings ?? {};
  const list = set.captions?.cues;
  const script = () => (set.captions?.lines ?? []).reduce(
    (all, line) => (line.was && (line.hide || line.text) ? all.replace(line.was, line.hide ? '' : line.text) : all),
    (pkg?.scenes ?? []).map((scene) => scene.narration ?? '').join('\n'),
  );
  return [...(list?.length ? list.map((cue) => cue.text) : [script()]), ...(set.captionOverride ?? []).map((over) => over.text)];
}
/** The style that is drawn. A moving look is the plain colour look over Devanagari words, and where his face leaves it too little room. The video has one
 *  look for all its captions, so both are decided from all of them: `texts` are the words at hand, look.hindi says that others of the same video have
 *  such letters, look.crowded names the moving looks that do not fit this video (crowds below; the server's for the Captions screen). */
export const drawnStyle = (look, texts) => (fxLook(look.style) && (look.hindi || look.crowded?.includes(look.style) || hasHindiLetters(texts)) ? 'colour' : look.style);
/** The lines of a caption of this look, as the video breaks them. words: [{ text }] -> [[text]]. */
export const lookLines = (words, look, spot) => linesOf(words, (text) => breakWidth(text, look.size), spot.room).map((line) => line.map((w) => w.text));

/** Where a caption of these lines stands: { x, bottom, size (the look's own) }. A spot without a rule says the place itself (the Captions screen). */
export function lookPlace(lines, { look, spot, marginV, measure }) {
  const fx = fxLook(look.style);
  const size = lookSize(fx, look.size);
  return spot.place?.({ lines: lines.map((line) => line.join(' ')), size, measure, marginV, block: blockOf(fx, lines) }) ?? { x: spot.x, bottom: spot.bottom, size };
}

/** Would this moving look need the picture made smaller where the plain captions do not (src/media/captions.js buildAss)? cues: cap.cues.js captionCues. */
export function crowds(cues, look, spot, measure) {
  if (!fxLook(look.style)) return false;
  const shown = cues.filter((c) => c.words.length).map((c) => ({ marginV: c.marginV, lines: lookLines(c.words, look, spot) }));
  const smaller = (placeOf) => shown.some((c) => Boolean(placeOf(c)?.header));
  return smaller((c) => lookPlace(c.lines, { look, spot, marginV: c.marginV, measure }))
    && !smaller((c) => spot.place?.({ lines: c.lines.map((line) => line.join(' ')), size: look.size, measure, marginV: c.marginV }));
}

const partsOf = (lines, at, look, more) => captionParts({ style: look.style, lines, at, colours: look.colours, keys: look.keys, important: look.important, ...more });

/** One caption at rest with its word number `on` being said, for a still picture: a frame for write-svg.js fxSvg. */
export function stillFrame({ lines, on, look, spot, marginV, measure }) {
  const at = lookPlace(lines, { look, spot, marginV, measure });
  const times = lines.flat().map((_, i) => ({ start: i, end: i + 1 })); // a second a word, so the word `on` is said at on + a half
  return frameAt(partsOf(lines, at, look, { cue: { start: 0, end: times.length }, times, motion: false }), Math.max(0, on) + 0.5);
}

/**
 * The captions of a video in a moving look, to be drawn at any second of it. cues: cap.cues.js captionCues. Each caption's parts are made once,
 * when it is first needed (parts(i)). indexAt(v): which caption stands (a paper strip is laid down a moment before its first word), -1: none.
 * near(v): for a still player between two captions, [index, second] of the next one (or the last) at rest. frame(i, v) -> { cue, frame }.
 */
export function lookTrack(cues, { look, spot, measure, motion = true }) {
  const full = cues.filter((c) => c.words.length).sort((a, b) => a.from - b.from);
  const made = new Map();
  const partsAt = (i) => {
    const cue = full[i];
    if (!cue) return [];
    if (!made.has(i)) {
      const lines = lookLines(cue.words, look, spot);
      const at = lookPlace(lines, { look, spot, marginV: cue.marginV, measure });
      made.set(i, partsOf(lines, at, look, { cue: { start: cue.from, end: cue.to }, next: full[i + 1]?.from, times: cue.words.map((w) => ({ start: w.from, end: w.to })), motion }));
    }
    return made.get(i);
  };
  return Object.freeze({
    parts: partsAt, // of caption i
    indexAt: (v) => full.findIndex((c) => v >= c.from - LEAD && v < c.to),
    near(v) {
      const i = full.findIndex((c) => c.from >= v);
      const n = i < 0 ? full.length - 1 : i;
      return n < 0 ? [-1, v] : [n, Math.min(full[n].from + RESTED, full[n].to - 0.01)];
    },
    // the caption after it too: its strip lands before the one that stands has gone
    frame: (i, v) => Object.freeze({ cue: full[i], frame: frameAt([...partsAt(i), ...partsAt(i + 1)], v) }),
  });
}
