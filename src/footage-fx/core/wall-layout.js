// Where a word, or a sheet of a page, lies on his wall. His outline is the one of the whole part (the app measures him
// over the take), so nothing moves behind him while it is up. Pure, px of a 1080 x 1920 picture; boxes are where the
// things lie in the camera's picture, and `views` say how the camera shows that picture while they are up.
import { hidden } from './outline.js';
import { PAGE_RULES } from './page-layout.js';
import { coverProblem } from './rules.js';

export const LETTERS = Object.freeze({ least: 150, most: 2, covered: 0.25 }); // px high; words; of any letter behind him
const AREA = Object.freeze({ x: 44, y: 210, right: 1036, bottom: 1190 });
const SQUEEZE = 0.78; // the narrowest a letter is printed, of its natural width
const NEAR = 0.75; // a word is made a little smaller before it is moved up, and much smaller only after that
const SIZE_STEP = 10;
const Y_STEP = 30;
const LEADING = 1.16; // from the top of one line of letters to the top of the next

const NO_WORD = 'Type the word to put on your wall.';
const TOO_MANY = 'Use at most 2 words on your wall.';
const LATIN = 'The wall prints English letters and numbers only.';
const TOO_LONG = 'This word is too long for your wall. Try a shorter word.';
const COVERED = 'Your head covers too much of this word. Try a shorter word.';
const PAGE_COVERED = 'Your head covers too much of this page. Mark a shorter passage.';

/** The width of a letter, in heights of a capital (Inter ExtraBold). */
const advance = (ch) => (ch === ' ' ? 0.45 : 'I1.,!:;\'|'.includes(ch) ? 0.45 : 'MW%@'.includes(ch) ? 1.3 : 0.96);
const unitsOf = (text) => [...text].reduce((sum, ch) => sum + advance(ch), 0);

/** A box of the camera's picture as the screen shows it at one view [s, tx, ty]. */
const shown = (box, [s, tx, ty]) => ({ x: (box.x - tx * 1080) / s, y: (box.y - ty * 1920) / s, w: box.w / s, h: box.h / s });

/** Whether the screen shows all of these boxes, off the captions, the buttons and the pop-ups, at every view. */
function onScreen(boxes, { zones, views }) {
  return views.every((view) => {
    const seen = boxes.map((box) => shown(box, view));
    return seen.every((b) => b.x >= 8 && b.x + b.w <= 1072 && b.y >= 100 && b.y + b.h <= 1800) && !coverProblem(seen, { zones });
  });
}

/** The letters of these lines, each line `size` px high with its left edge from `x(width)` and the block's top at y. */
function lettersAt(lines, { size, y, x }) {
  return lines.flatMap((line, row) => {
    const natural = unitsOf(line.text) * size;
    const squeeze = Math.min(1, (AREA.right - AREA.x) / natural);
    let left = x(natural * squeeze);
    let { word } = line; // a space on a line: the next word begins
    return [...line.text].flatMap((ch) => {
      const w = advance(ch) * size * squeeze;
      const box = { ch, x: left, y: y + row * size * LEADING, w, h: size, word };
      left += w;
      if (ch !== ' ') return [box];
      word += 1;
      return [];
    });
  });
}

const within = (width, centre) => Math.min(AREA.right - width, Math.max(AREA.x, centre - width / 2));

/** Where a block may stand from side to side, in the order tried. */
function sides(place, head) {
  const centre = head.x + head.w / 2;
  const left = () => AREA.x;
  const right = (width) => AREA.right - width;
  const middle = (width) => within(width, centre);
  return { auto: [middle, left, right], high: [middle], left: [left], right: [right] }[place];
}

/** From the preferred top upward, then nothing below it: a word never drops toward his chest. */
function tops(place, head, height) {
  const preferred = { auto: head.y - 0.6 * height, left: head.y + head.h / 2 - height / 2, right: head.y + head.h / 2 - height / 2, high: AREA.y }[place];
  const start = Math.min(AREA.bottom - height, Math.max(AREA.y, preferred));
  const made = [];
  for (let y = start; y > AREA.y; y -= Y_STEP) made.push(y);
  return [...made, AREA.y];
}

/** The first arrangement of these lines that reads: moved and sized in the order above. */
function arranged(lines, { size, place, outline, zones, views }) {
  const widest = Math.max(...lines.map((line) => unitsOf(line.text)));
  const most = Math.min(size, Math.floor((AREA.right - AREA.x) / (widest * SQUEEZE)));
  if (most < LETTERS.least) return null;
  const sizes = [];
  for (let s = most; s > LETTERS.least; s -= SIZE_STEP) sizes.push(s);
  sizes.push(LETTERS.least);
  const height = (s) => s * (1 + (lines.length - 1) * LEADING);
  for (const group of [sizes.filter((s) => s >= most * NEAR), sizes.filter((s) => s < most * NEAR)]) {
    for (const y of tops(place, outline[0], height(most))) {
      for (const s of group) {
        if (y + height(s) > AREA.bottom) continue;
        for (const x of sides(place, outline[0])) {
          const letters = lettersAt(lines, { size: s, y, x });
          if (letters.every((l) => hidden(outline, l) <= LETTERS.covered) && onScreen(letters, { zones, views })) return { letters, size: s, lines: lines.length };
        }
      }
    }
  }
  return null;
}

/** { letters: [{ ch, x, y, w, h, word }], size, lines } for one or two words, or { refuse }. */
export function layWords({ text, size, place, outline, zones = [], views = [[1, 0, 0]] }) {
  const list = String(text ?? '').trim().toUpperCase().split(/\s+/).filter(Boolean);
  if (!list.length) return { refuse: NO_WORD };
  if (list.length > LETTERS.most) return { refuse: TOO_MANY };
  if (!list.every((word) => /^[\x21-\x7e₹]+$/.test(word))) return { refuse: LATIN };
  const oneLine = [{ text: list.join(' '), word: 0 }];
  const stacked = list.length > 1 ? [list.map((word, i) => ({ text: word, word: i }))] : [];
  for (const lines of [oneLine, ...stacked]) {
    const made = arranged(lines, { size, place, outline, zones, views });
    if (made) return made;
  }
  const narrowest = Math.max(...list.map(unitsOf)) * SQUEEZE * LETTERS.least;
  return { refuse: narrowest > AREA.right - AREA.x ? TOO_LONG : COVERED };
}

// a sheet behind him is smaller than a close-up: wide and short, so that its words stand above his head
export const ON_WALL = Object.freeze({ ...PAGE_RULES, textMost: Object.freeze({ w: 880, h: 420 }), letterLeast: 30, letterMost: 46, padding: 36 });
const SHEET = Object.freeze({ skirt: 260, narrowest: 500, word: 26, mean: 0.03, one: 0.12 }); // a page is for reading: hardly any of it behind him

/** Whether the words of a passage, as they lie on the sheet, can be read past him. */
function readable(boxes, { outline, zones, views }) {
  const shares = boxes.map((box) => hidden(outline, box));
  return Math.max(...shares) <= SHEET.one && shares.reduce((a, b) => a + b, 0) / shares.length <= SHEET.mean && onScreen(boxes, { zones, views });
}

/**
 * A sheet for a passage as page-layout.js sets it (`layout`: { sheet, words }), at most `width` wide: its words above or
 * beside him and blank paper running on behind him. { sheet: { x, y, w, h }, scale } or { refuse }.
 */
export function laySheet({ layout, width, place, outline, zones = [], views = [[1, 0, 0]] }) {
  const [head] = outline;
  const widest = Math.min(width, layout.sheet.w);
  for (let w = widest; w >= Math.min(widest, SHEET.narrowest); w -= 40) {
    const scale = w / layout.sheet.w;
    if (Math.min(...layout.words.map((b) => b.h)) * scale < SHEET.word) break;
    const preferred = Math.max(AREA.y, head.y - 0.65 * layout.sheet.h * scale);
    const tried = [];
    for (let y = preferred; y > AREA.y; y -= 20) tried.push(y);
    for (const y of [...tried, AREA.y]) {
      for (const side of sides(place, head)) {
        const x = side(w);
        const boxes = layout.words.map((b) => ({ x: x + b.x * scale, y: y + b.y * scale, w: b.w * scale, h: b.h * scale }));
        if (readable(boxes, { outline, zones, views })) return { sheet: { x, y, w, h: layout.sheet.h * scale + SHEET.skirt }, scale };
      }
    }
  }
  return { refuse: PAGE_COVERED };
}
