// What the video from his recording still says: its kept sentences, without the words he cut inside them. Pure: the plan and the heard words
// are given, so the suggestions (edit-propose/inputs.js) and the other questions to an AI (his-words.js) leave out the same.
import { insideLine, isCutIn, wordCutsOf } from './edit-words.js';

/** The words of a kept line that are in the video: without the ones he cut inside it. */
function saidIn(line, plan, words) {
  const ranges = wordCutsOf(plan, line.takeId);
  if (!ranges.length || !words) return line.text;
  const cutByPlace = isCutIn(ranges);
  const cutByTime = (w) => ranges.some((r) => (w.start + w.end) / 2 > r.from && (w.start + w.end) / 2 < r.to);
  const inLine = words.flatMap((w, i) => (insideLine(w, line) ? [{ w, cut: cutByPlace(i) || cutByTime(w) }] : []));
  return inLine.some((x) => x.cut) ? inLine.filter((x) => !x.cut).map((x) => x.w.text).join(' ') : line.text;
}

/** The sentences his recording's video still says, each without the words he cut: [line]. `wordsOf(takeId)`: the heard words of a take, or null. */
export const saidLines = (plan, wordsOf) => plan.lines.filter((l) => l.status === 'kept').map((l) => ({ ...l, text: saidIn(l, plan, wordsOf(l.takeId)) }));

/** What a point still says, from `saidLines`. */
export const narrationOf = (lines, sceneId) => lines.filter((l) => l.sceneId === sceneId).map((l) => l.text).join(' ');

/** Whether a heard word of a take is still in the video: (word, its number) => boolean. */
export function isSaidIn(plan, takeId) {
  const lines = plan.lines.filter((l) => l.status === 'kept' && l.takeId === takeId);
  const ranges = wordCutsOf(plan, takeId);
  const cut = isCutIn(ranges);
  return (word, index) => !cut(index) && lines.some((l) => insideLine(word, l));
}
