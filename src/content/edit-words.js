// Pure: single words he cuts or keeps inside kept lines (P1C `words.cut`). They live in takePlan.wordCuts, never in
// takeExcludes: the line finder drops a whole telling that touches an excluded range (src/edit/choose.js), so one cut
// "umm" would hide its whole line. The join cuts them out of the pieces after the line finder (src/edit/word-cuts.js).
// Every function returns new objects; no input is changed.
import { invalid } from '../core/errors.js';
import { SAME_TIME, fitsWords } from '../edit/word-times.js';

export const MAX_WORD_RANGES = 100;
export const MAX_WORD_CUT_TAKES = 30;
const EPS = 0.001;

/** Index ranges sorted and joined where they overlap or touch, as new objects. */
export function mergeIndexRanges(ranges) {
  return [...ranges].sort((a, b) => a.firstWord - b.firstWord).reduce((out, r) => {
    const last = out.at(-1);
    if (last && r.firstWord <= last.lastWord + 1) return [...out.slice(0, -1), { firstWord: last.firstWord, lastWord: Math.max(last.lastWord, r.lastWord) }];
    return [...out, { firstWord: r.firstWord, lastWord: r.lastWord }];
  }, []);
}

/** The parts of `ranges` that no range of `holes` covers (new objects). */
function withoutIndices(ranges, holes) {
  return holes.reduce((pieces, hole) => pieces.flatMap((p) => {
    if (hole.lastWord < p.firstWord || hole.firstWord > p.lastWord) return [p];
    return [
      ...(hole.firstWord > p.firstWord ? [{ firstWord: p.firstWord, lastWord: hole.firstWord - 1 }] : []),
      ...(hole.lastWord < p.lastWord ? [{ firstWord: hole.lastWord + 1, lastWord: p.lastWord }] : []),
    ];
  }), ranges);
}

/** The kept lines of one take (times on its transcript clock). */
export const keptLinesOf = (plan, takeId) => (plan?.lines ?? []).filter((l) => l.status === 'kept' && l.takeId === takeId && l.end > l.start);
export const insideLine = (word, line) => word.start >= line.start - EPS && word.end <= line.end + EPS;
/** Whether words of an insert are in this sentence: it may stand over the words of two. */
export const standsOnLine = (insert, line) => line.start < insert.to - EPS && line.end > insert.from + EPS;

/** The measured words `firstWord..lastWord` of a take, or a plain refusal. */
export function measuredWords(words, firstWord, lastWord) {
  if (!Array.isArray(words)) throw invalid('Choose measured words of this take');
  if (lastWord < firstWord) throw invalid('The range ends before it starts.');
  if (!words[firstWord] || !words[lastWord]) throw invalid('That word is not in this take.');
  const chosen = words.slice(firstWord, lastWord + 1);
  if (chosen.some((w) => w.est)) throw invalid('Choose measured words of this take, not estimated timing');
  return chosen;
}

/** The cut index ranges of a take in a plan. */
export const wordCutsOf = (plan, takeId) => (plan?.wordCuts ?? []).find((x) => x.takeId === takeId)?.ranges ?? [];
export const isCutIn = (ranges) => (index) => ranges.some((r) => index >= r.firstWord && index <= r.lastWord);

export const STALE_WORDS = 'Your words changed. Reset the edit.';

/** The number the Edit screen shows for an insert: its place among the inserts of its take, from 1 (they are kept by time). */
export const insertNumber = (inserts, insert) => inserts.filter((i) => i.takeId === insert.takeId).indexOf(insert) + 1;
/** The two refusals that keep an insert from losing its words or its sentence, worded once for the editor, chat and an AI batch. */
export const underInsert = (n) => `These words are under Insert ${n}. Take the insert off first, or keep at least one word.`;
export const sentenceHasInsert = (n) => `This sentence has Insert ${n} on it. Take the insert off first, then leave the sentence out.`;
export { SAME_TIME, fitsWords };

const indicesIn = (words, line) => words.flatMap((w, i) => (insideLine(w, line) ? [i] : []));

/** A new plan with the words cut (`cut: true`) or kept again (`cut: false`). context.takeWords: the take's saved words; context.inserts: the video's inserts (cutting every word under one is refused). */
export function applyWordCut(plan, command, { takeWords, inserts = [] } = {}) {
  if (plan.engine !== 'lines') throw invalid('Plan the takes line by line before cutting words');
  const words = takeWords;
  const lines = keptLinesOf(plan, command.takeId);
  for (const r of command.ranges) {
    const chosen = measuredWords(words, r.firstWord, r.lastWord);
    if (command.cut && !chosen.every((w) => lines.some((l) => insideLine(w, l)))) throw invalid('Cut only words inside a kept sentence');
  }
  const prior = wordCutsOf(plan, command.takeId);
  if (prior.some((r) => !fitsWords(words, r.firstWord, r.lastWord, r.from, r.to))) throw invalid(STALE_WORDS);
  const asked = mergeIndexRanges(command.ranges);
  const indices = command.cut ? mergeIndexRanges([...prior, ...asked]) : withoutIndices(mergeIndexRanges(prior), asked);
  if (indices.length > MAX_WORD_RANGES) {
    throw invalid(command.cut
      ? `A take holds at most ${MAX_WORD_RANGES} word cuts. Keep some words first.`
      : `Keeping these words would make ${indices.length} separate cuts; a take holds at most ${MAX_WORD_RANGES}. Keep a whole cut instead.`);
  }
  if (command.cut) {
    const isCut = isCutIn(indices);
    const wasCut = isCutIn(prior);
    const allCut = (i, cutAt) => Array.from({ length: i.toWord - i.fromWord + 1 }, (_, k) => i.fromWord + k).every(cutAt);
    const buried = inserts.find((i) => i.takeId === command.takeId && allCut(i, isCut) && !allCut(i, wasCut));
    if (buried) throw invalid(underInsert(insertNumber(inserts, buried)));
    const touched = lines.filter((l) => asked.some((r) => words[r.firstWord].start < l.end + EPS && words[r.lastWord].end > l.start - EPS));
    if (touched.some((l) => indicesIn(words, l).every(isCut))) throw invalid('This would cut every word of a sentence. Leave out the whole sentence instead.');
  }
  const ranges = indices.map((r) => ({ firstWord: r.firstWord, lastWord: r.lastWord, from: words[r.firstWord].start, to: words[r.lastWord].end }));
  if (ranges.some((r) => !(r.to > r.from))) {
    throw invalid(command.cut
      ? 'That word has no length in the transcript, so it cannot be cut on its own. Cut it together with a word next to it.'
      : 'That word has no length in the transcript, so it cannot stay cut on its own. Keep that word too, or keep the whole cut.');
  }
  return withTakeCuts(plan, command.takeId, ranges);
}

/** The plan with one take's cut ranges replaced in place (a new take goes last; none left = no entry, no empty list). */
function withTakeCuts(plan, takeId, ranges) {
  const entry = ranges.length ? [{ takeId, ranges }] : [];
  const current = plan.wordCuts ?? [];
  const wordCuts = current.some((x) => x.takeId === takeId) ? current.flatMap((x) => (x.takeId === takeId ? entry : [x])) : [...current, ...entry];
  if (wordCuts.length > MAX_WORD_CUT_TAKES) throw invalid(`Word cuts fit at most ${MAX_WORD_CUT_TAKES} takes`);
  const { wordCuts: _old, ...rest } = plan;
  return wordCuts.length ? { ...rest, wordCuts } : rest;
}
