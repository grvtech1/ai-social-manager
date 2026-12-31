// What a video really opens with, and whether that is still the hook its label (question, outcome, ...) was written for.
// A changed first sentence loses the label, so a result is never learned under the wrong one. Pure.

export const wordsOf = (text) => String(text ?? '').toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];

const keptLines = (pkg) => (pkg?.takePlan?.lines ?? []).filter((line) => line.status === 'kept');

/** The first words heard: the first kept line of his takes, else the first scene's words. '' when neither says any. */
export const openingSaid = (pkg) => keptLines(pkg)[0]?.text ?? pkg?.scenes?.[0]?.narration ?? '';

/** Whether words or a stretch he cut out of the take fall inside this line. */
function trimmed(plan, line) {
  const ranges = [...(plan.wordCuts ?? []), ...(plan.takeExcludes ?? [])].filter((cut) => cut.takeId === line.takeId).flatMap((cut) => cut.ranges);
  return ranges.some((range) => range.from < line.end && range.to > line.start);
}

/**
 * Whether the video opens with its chosen hook, as far as its package shows. Words that are not known to have changed
 * (no hook text, or no script) keep the label; a mark left by an edit, cut words or other first words drop it.
 */
export function opensWithHook(pkg) {
  const hook = pkg?.hooks?.[pkg.recommendedHook];
  if (hook?.angleDropped) return false;
  const lines = pkg?.takePlan?.lines ?? [];
  const kept = keptLines(pkg);
  if (lines.length && !kept.length) return false; // none of the words it was to open with were kept
  if (kept.length && trimmed(pkg.takePlan, kept[0])) return false;
  const wanted = wordsOf(hook?.text);
  const said = wordsOf(kept.length ? kept.map((line) => line.text).join(' ') : pkg?.scenes?.[0]?.narration);
  if (!wanted.length || !said.length) return true;
  return wanted.every((word, i) => said[i] === word);
}
