// UI3 step 8 S1: what Reset takes away, counted from the draft's history (the server's list of steps, `applied` while not undone). Pure.
// His own cuts are the plain word cuts (no kind); the AI pass, a clean up, an insert, a speed or a caption change are "other changes".
const isOwnCut = (step) => step?.type === 'words.cut' && !step.kind;

/** { cuts, other }: the applied steps of the history. Steps he already undid are not counted: Reset clears them too, but they are not in his edit. */
export function lossOf(history) {
  const applied = Array.isArray(history) ? history.filter((h) => h?.applied) : [];
  const cuts = applied.filter(isOwnCut).length;
  return { cuts, other: applied.length - cuts };
}
