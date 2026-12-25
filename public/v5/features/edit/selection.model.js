// UI3 step 8 S4: the words a drag (or Shift+Arrow) selects, what the bar over them says, and the ONE command it sends. Pure. A selection is { from, to } word numbers (either
// way round); only words of kept sentences that were measured can be cut, so the false start and estimated words are never part of it. Shift+click keeps its own way
// (doc.model.js rangeCommand).
import { STRINGS } from '../../strings/en.js';
import { toRanges, wholeLinesCut } from './doc.model.js';

const E = STRINGS.edit;

const selectable = (doc, i) => doc.lines[doc.words[i]?.line]?.kind === 'kept' && !doc.words[i].est;

/** { words, mode: 'cut' | 'keep' | null, count, line } : the selectable words between the two ends; 'cut' when any is kept (count = those), 'keep' when all are cut. */
export function selectionOf(doc, { from, to }) {
  const [lo, hi] = from <= to ? [from, to] : [to, from];
  const words = Array.from({ length: hi - lo + 1 }, (_, k) => lo + k).filter((i) => selectable(doc, i));
  const kept = words.filter((i) => !doc.words[i].cut);
  const mode = kept.length ? 'cut' : words.length ? 'keep' : null;
  return { words, mode, count: mode === 'cut' ? kept.length : words.length, line: words.length ? doc.words[words.at(-1)].line : null };
}

/** The press on the bar: { command } (one words.cut over the runs it changes) | { offer } (it would empty a sentence) | { error } | null. */
export function selectionCommand(doc, range) {
  const { words, mode } = selectionOf(doc, range);
  if (!mode) return null;
  const change = words.filter((i) => doc.words[i].cut === (mode === 'keep'));
  if (mode === 'cut') {
    const whole = wholeLinesCut(doc, new Set(change));
    if (whole.length > 1) return { error: E.wholeSentences };
    if (whole.length === 1) return { offer: { lineId: whole[0].id, command: { type: 'line.decision', lineId: whole[0].id, decision: 'drop' } } };
  }
  return { command: { type: 'words.cut', takeId: doc.takeId, ranges: toRanges(change), cut: mode === 'cut' } };
}

/** Shift+Arrow: the far end moves to the next selectable word in that direction (dir 1 or -1); at the end of the transcript it stays. */
export function stepRange(doc, range, dir) {
  for (let i = range.to + dir; i >= 0 && i < doc.words.length; i += dir) {
    if (selectable(doc, i)) return { from: range.from, to: i };
  }
  return range;
}
