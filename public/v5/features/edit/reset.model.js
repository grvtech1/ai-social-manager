// UI3 step 8 S1: what Reset takes away. The cuts are counted from the draft as it is now (a cut he put back is not one, and one step can make many cuts);
// "other" says only whether some other kind of change was saved (a count of steps would be wrong: a speed set twice is one change). Pure.

/** { cuts, other }: cut ranges and sentences left out in `doc` now; other = an applied step that is not a plain word cut. Steps he already undid count for nothing. */
export function lossOf(history, doc) {
  const applied = Array.isArray(history) ? history.filter((h) => h?.applied) : [];
  const cuts = doc ? doc.cutRanges.length + doc.lines.filter((l) => l.kind === 'dropped').length : 0;
  return { cuts, other: applied.some((h) => h?.type !== 'words.cut') };
}
