// The words he has chosen in his text: with a drag, with Shift+Arrow word by word (Left, Right) or sentence by sentence (Up, Down). Pure. A selection is
// { from, to } word numbers, either way round; `seen(line)` says which sentences stand on the page, and no other is ever part of it.
import { plays, stepOf, wordsIn } from './cut.model.js';

/** { words (marked in the text), step (what a press on the bar does: cut them, or put them back when none is in the video), line (the sentence where he let go: the bar stands under it) }. */
export function selectionOf(doc, range, seen) {
  const words = wordsIn(doc, range, seen);
  const last = range.to >= range.from ? words.at(-1) : words[0];
  return { words, step: stepOf(doc, words, words.some((i) => plays(doc, i))), line: words.length ? doc.words[last].line : null };
}

/** Shift+Left, Shift+Right: the far end moves to the next word that can be chosen (dir 1 or -1); at the end of the text it stays. */
export function stepRange(doc, range, dir, seen) {
  for (let i = range.to + dir; i >= 0 && i < doc.words.length; i += dir) {
    if (!doc.words[i].unheard && wordsIn(doc, { from: i, to: i }, seen).length) return { from: range.from, to: i };
  }
  return range;
}

/**
 * Shift+Down (dir 1), Shift+Up (-1): whole sentences. With nothing chosen it takes the sentence he is at (`k`); from inside a
 * sentence it goes to the end of that one; then it takes the next sentence, or gives the last one back. null: no such sentence.
 */
export function stepLines(doc, range, dir, k, seen) {
  const ends = doc.lines.map((l) => wordsIn(doc, { from: l.words[0], to: l.words.at(-1) }, seen)).filter((w) => w.length).map((w) => ({ first: w[0], last: w.at(-1) }));
  const at = (line) => ends.findIndex((e) => doc.words[e.first].line === line);
  const whole = (a, b, down) => (down ? { from: ends[a].first, to: ends[b].last } : { from: ends[a].last, to: ends[b].first });
  if (!range) return at(k) < 0 ? null : whole(at(k), at(k), dir > 0);
  const [a, b] = [at(doc.words[range.from].line), at(doc.words[range.to].line)];
  if (a < 0 || b < 0) return null;
  const inside = range.to !== ends[b].first && range.to !== ends[b].last;
  const next = inside ? b : Math.max(0, Math.min(ends.length - 1, b + dir));
  const moved = whole(a, next, next > a || (next === a && dir > 0));
  return range.from === ends[a].first || range.from === ends[a].last ? moved : { from: range.from, to: moved.to };
}
