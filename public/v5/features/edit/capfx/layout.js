// Where every word of a moving caption stands, in pixels of the 1080 x 1920 video. A caption's lines come in as they were broken (cap.breaks.js):
// nothing is broken here again. Pure, for the render and for the browser. `size` is the caption's ASS font size: libass draws a font so that its
// whole height (ascent + descent) is that size.
import { ADVANCE_RUNS, FONT_UNITS } from './metrics.js';

const ADVANCES = new Map(ADVANCE_RUNS.flatMap(([from, widths]) => widths.map((w, i) => [from + i, w])));
const HEIGHT = FONT_UNITS.ascent + FONT_UNITS.descent;

// A sign the caption font does not have is drawn by another font of the computer: an emoji about as wide as the line is high (measured: 1.03 of
// the size, a flag 0.68), a letter of another script about 0.75. Marks that are drawn into the sign before them take no room.
const DRAWN_INTO = /^[\u200D\uFE0F\p{Emoji_Modifier}]$/u;
const EMOJI = /^\p{Extended_Pictographic}$/u;
const FLAG_HALF = /^\p{Regional_Indicator}$/u;
const beyond = (ch) => (DRAWN_INTO.test(ch) ? 0 : (EMOJI.test(ch) ? 1.04 : FLAG_HALF.test(ch) ? 0.35 : 0.78) * HEIGHT);

const unitsOf = (text, other) => [...String(text)].reduce((sum, ch) => sum + (ADVANCES.get(ch.codePointAt(0)) ?? other(ch)), 0);

/** How far the pen moves over `text`; `spacing` px stand after every letter. */
export const widthOf = (text, size, spacing = 0) => (unitsOf(text, beyond) * size) / HEIGHT + spacing * [...String(text)].length;
/** The same in the measure the captions are broken and wrapped in (src/media/fonts.js measure): wider than what is drawn. */
export const breakWidth = (text, size) => (unitsOf(text, () => FONT_UNITS.missing) * size) / FONT_UNITS.em;

export const emOf = (size) => (size * FONT_UNITS.em) / HEIGHT;
export const dropOf = (size) => (size * FONT_UNITS.descent) / HEIGHT; // from the base line to the bottom of the line box
export const capOf = (size) => (size * FONT_UNITS.cap) / HEIGHT;
export const xOf = (size) => (size * FONT_UNITS.x) / HEIGHT;

const spaceOf = (size, { spacing = 0, space = 1 }) => widthOf(' ', size, spacing) * space;

/** The width of one line of words as it is drawn. */
export function lineWidth(words, size, look) {
  const all = words.reduce((sum, text) => sum + widthOf(text, size, look.spacing ?? 0), 0);
  return all + spaceOf(size, look) * Math.max(0, words.length - 1);
}
export const widest = (lines, size, look) => Math.max(0, ...lines.map((line) => lineWidth(line, size, look)));

/**
 * lines ([[text]]) -> the lines with every word placed: { words: [{ text, n, x, base, w }], x0, x1, base }. `middle`: the centre of each line;
 * `base`: the base line of the last one; `step`: from one base line to the next. n counts the words through the whole caption.
 */
export function placeLines(lines, { size, look, step, middle, base }) {
  const before = lines.map((_, i) => lines.slice(0, i).reduce((sum, line) => sum + line.length, 0));
  return lines.map((line, k) => {
    const y = base - (lines.length - 1 - k) * step;
    const left = middle - lineWidth(line, size, look) / 2;
    const gap = spaceOf(size, look);
    const words = line.reduce((out, text, j) => {
      const prev = out.at(-1);
      return [...out, { text, n: before[k] + j, x: prev ? prev.x + prev.w + gap : left, base: y, w: widthOf(text, size, look.spacing ?? 0) }];
    }, []);
    return { words, x0: left, x1: words.at(-1).x + words.at(-1).w, base: y };
  });
}
