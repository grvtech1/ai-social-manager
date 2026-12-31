// His caption colours on the moving looks: which dark or light stands on the box and on the paper. Pure.

const DARK = '#15130F';
const LIGHT = '#FFFFFF';

/** How bright a #rrggbb colour is, 0 to 1 (WCAG). */
export function brightness(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** The word on a box of this colour. */
export const inkOn = (box) => (brightness(box) > 0.3 ? DARK : LIGHT);
/** His text colour where it can be read on cream paper, else dark ink. */
export const onPaper = (text) => (brightness(text) < 0.18 ? text : DARK);
/** A word that nothing marks just now: a key word keeps the key colour, as in the other looks. */
export const plainWord = (word, colours, keyed) => (keyed.has(word.n) ? colours.key : colours.text);
