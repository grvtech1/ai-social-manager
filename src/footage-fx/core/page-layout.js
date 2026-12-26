// A passage of a real page -> where each of its pieces lies on the close-up sheet. Pure.
// The page's own lines are kept when the whole passage is readable like that. Otherwise the page's own word pictures are
// set again into shorter lines: the same letters in the same order, only the line breaks differ.
//
// pageLayout({ page: { width, height }, passage: box, words: [box] })   boxes in page pixels; a word box is as high as
//   -> { refuse }                                                      its text size (what a browser's range gives)
//   -> { sheet: { w, h }, tiles: [{ from, to }], words: [box], scale, letter, reflowed }
//      sheet and `to` in px of a 1080 x 1920 picture, from the sheet's top left; words[i] is where input word i lies.

export const PAGE_RULES = Object.freeze({
  wordsMost: 28, // "about 25"
  letterLeast: 44, // text size on a 1080 wide picture
  letterMost: 72,
  textMost: Object.freeze({ w: 860, h: 780 }),
  padding: 52, // paper around the text
  sheetMost: Object.freeze({ w: 860 + 104, h: 780 + 104 }),
});

const PICK = 'Pick a passage on the page.';
const LONG = 'That passage is too long to read here. Pick at most 25 words.';
const CUT = 'The passage cuts a word in half. Pick whole words.';
const SMALL = 'The text of this passage is too small to read here. Pick a shorter passage.';
const SLACK = 2; // page px

const median = (list, otherwise) => (list.length ? [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)] : otherwise);
const inside = (box, outer) => box.x >= outer.x - SLACK && box.y >= outer.y - SLACK
  && box.x + box.w <= outer.x + outer.w + SLACK && box.y + box.h <= outer.y + outer.h + SLACK;
const middle = (box) => box.y + box.h / 2;
const tallest = (boxes) => Math.max(...boxes.map((b) => b.h));
/** A box the app may hand in: finite numbers and some size. */
export const isBox = (box) => Boolean(box) && [box.x, box.y, box.w, box.h].every(Number.isFinite) && box.w > 0 && box.h > 0;

/** The words as the page's lines, each left to right: [[{ ...box, i }]]. */
function linesOf(words) {
  const sorted = words.map((box, i) => ({ ...box, i })).sort((a, b) => middle(a) - middle(b));
  const lines = sorted.reduce((all, word) => {
    const last = all.at(-1);
    return last && middle(word) - middle(last[0]) < 0.6 * last[0].h
      ? [...all.slice(0, -1), [...last, word]] : [...all, [word]];
  }, []);
  return lines.map((line) => [...line].sort((a, b) => a.x - b.x).map((word) => ({ ...word, lineH: tallest(line) })));
}

/** Gap between words and distance between lines, as printed. */
function measures(lines) {
  const h = median(lines.flat().map((w) => w.h), 0);
  const gap = median(lines.flatMap((l) => l.slice(1).map((w, i) => w.x - l[i].x - l[i].w)).filter((g) => g > 0), 0.3 * h);
  const pitch = median(lines.slice(1).map((l, i) => middle(l[0]) - middle(lines[i][0])), 1.45 * h);
  return { gap, pitch };
}

/** The height of the strip a line of height h is cut out with: never less than the line, never reaching the next one. */
const bandOf = (h, { pitch }) => Math.max(h, Math.min(pitch * 0.96, h * 1.45));
/** The room a set line of height h gets: the page's own, closer when that would look airy at this size. */
const roomOf = (h, { pitch }) => Math.max(1.2 * h, Math.min(pitch, 1.38 * h));

/** Lines the page broke on purpose (a heading, a paragraph end) start a new block: the next word would have fitted. */
function blocksOf(lines, right, gap) {
  return lines.reduce((blocks, line, n) => {
    const before = lines[n - 1];
    const forced = before && before.at(-1).x + before.at(-1).w + gap + line[0].w <= right - SLACK;
    return !before || forced ? [...blocks, line] : [...blocks.slice(0, -1), [...blocks.at(-1), ...line]];
  }, []);
}

function wrap(words, width, gap) {
  return words.reduce((lines, word) => {
    const last = lines.at(-1);
    return last && last.width + gap + word.w <= width
      ? [...lines.slice(0, -1), { words: [...last.words, word], width: last.width + gap + word.w }]
      : [...lines, { words: [word], width: word.w }];
  }, []);
}

/** The narrowest wrap with as few lines as `width` needs, so no line is left with one lonely word. */
function balanced(words, width, gap) {
  const lines = wrap(words, width, gap).length;
  let [low, high] = [Math.max(...words.map((w) => w.w)), width];
  while (high - low > 1) {
    const half = (low + high) / 2;
    if (wrap(words, half, gap).length > lines) low = half;
    else high = half;
  }
  return wrap(words, high, gap);
}

/** The page's own lines at one scale, or null when they cannot be read like that. */
function asPrinted(lines, passage, sizes, rules) {
  const least = Math.min(...lines.flat().map((w) => w.h));
  const { textMost, letterLeast, letterMost, padding } = rules;
  const scale = Math.min(textMost.w / passage.w, textMost.h / passage.h, letterMost / least);
  if (least * scale < letterLeast) return null;
  const to = (box) => ({ x: padding + (box.x - passage.x) * scale, y: padding + (box.y - passage.y) * scale, w: box.w * scale, h: box.h * scale });
  const strips = lines.map((line) => {
    const band = bandOf(line[0].lineH, sizes);
    return { x: passage.x, y: middle(line[0]) - band / 2, w: passage.w, h: band };
  });
  return {
    sheet: { w: passage.w * scale + 2 * padding, h: passage.h * scale + 2 * padding },
    tiles: strips.map((from) => ({ from, to: to(from) })),
    words: lines.flat().sort((a, b) => a.i - b.i).map(to),
    scale,
    letter: least * scale,
    reflowed: false,
  };
}

/** The blocks wrapped at one scale: { rows: [{ words, width, y }], width, height } in page px. */
function setAt(blocks, scale, sizes, rules) {
  const wrapped = blocks.map((words) => balanced(words, rules.textMost.w / scale, sizes.gap));
  let y = 0;
  const rows = wrapped.flatMap((lines, block) => lines.map((line, n) => {
    const room = roomOf(tallest(line.words), sizes);
    if (block && !n) y += 0.45 * room; // a little air before a new block
    const row = { ...line, y, room };
    y += room;
    return row;
  }));
  return { rows, width: Math.max(...rows.map((r) => r.width)), height: y };
}

function setAgain(blocks, sizes, rules) {
  const least = Math.min(...blocks.flat().map((w) => w.h));
  const { textMost, letterLeast, letterMost, padding } = rules;
  const fits = (scale) => {
    const set = setAt(blocks, scale, sizes, rules);
    return set.width * scale <= textMost.w && set.height * scale <= textMost.h ? set : null;
  };
  for (let scale = letterMost / least; scale * least >= letterLeast - 1e-9; scale /= 1.02) {
    const set = fits(scale);
    // a little smaller is worth it when it saves a line (a heading broken into three reads worse than a smaller one)
    const smaller = Math.max(scale * 0.86, letterLeast / least);
    if (!set || (fits(smaller)?.rows.length ?? set.rows.length) < set.rows.length) continue;
    const pad = Math.min(3, sizes.gap * 0.4);
    const placed = set.rows.flatMap((row) => {
      let x = 0;
      return row.words.map((word) => {
        const at = x;
        x += word.w + sizes.gap;
        const top = row.y + (row.room - word.h) / 2;
        const band = bandOf(word.lineH, sizes);
        const to = { x: padding + at * scale, y: padding + top * scale, w: word.w * scale, h: word.h * scale };
        const strip = { x: word.x - pad, y: middle(word) - band / 2, w: word.w + 2 * pad, h: band };
        const whole = { x: to.x - pad * scale, y: padding + (row.y + (row.room - band) / 2) * scale, w: strip.w * scale, h: strip.h * scale };
        return { i: word.i, to, tile: { from: strip, to: whole } };
      });
    }).sort((a, b) => a.i - b.i);
    return {
      sheet: { w: set.width * scale + 2 * padding, h: set.height * scale + 2 * padding },
      tiles: placed.map((p) => p.tile),
      words: placed.map((p) => p.to),
      scale,
      letter: least * scale,
      reflowed: true,
    };
  }
  return null;
}

/** `rules`: other sizes than the close-up's, for a sheet that is smaller on the screen. */
export function pageLayout({ page, passage, words, rules = PAGE_RULES }) {
  if (!isBox(passage) || !Array.isArray(words) || !words.length || !words.every(isBox)) return { refuse: PICK };
  if (words.length > PAGE_RULES.wordsMost) return { refuse: LONG };
  const whole = inside(passage, { x: 0, y: 0, w: page.width, h: page.height }) && words.every((w) => inside(w, passage));
  if (!whole) return { refuse: CUT };
  const lines = linesOf(words);
  const sizes = measures(lines);
  return asPrinted(lines, passage, sizes, rules) ?? setAgain(blocksOf(lines, passage.x + passage.w, sizes.gap), sizes, rules) ?? { refuse: SMALL };
}
