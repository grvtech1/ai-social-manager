// Pure: his word cuts (takePlan.wordCuts, made by the editor's `words.cut`) applied to the join's story AFTER the line
// finder chose it. A cut inside a piece becomes one of its cut-outs, which cut.js cuts on his sound like a slip; a cut at
// a piece's edge moves that edge instead. The lines are not touched, so a cut word never makes its line "in no take".
// Returns a new story; the input is never changed.

export const EDITOR_CUT_WHY = 'cut in the editor';
const EPS = 0.001;
const MAX_TEXT = 200;

const nextStart = (words, t) => words?.find((w) => w.start >= t - EPS)?.start ?? t;
const prevEnd = (words, t) => words?.findLast((w) => w.end <= t + EPS)?.end ?? t;
const textOf = (words, r) => (words ?? []).filter((w) => w.start >= r.from - EPS && w.end <= r.to + EPS).map((w) => w.text).join(' ').slice(0, MAX_TEXT);

/** One piece with the cuts of its take: edges moved, inner cuts added as cut-outs (all in time order). */
function cutPiece(piece, ranges, words) {
  const inside = ranges.filter((r) => r.from < piece.end - EPS && r.to > piece.start + EPS);
  if (!inside.length) return piece;
  let start = piece.start;
  let end = piece.end;
  const added = [];
  for (const r of inside) {
    if (r.from <= start + EPS) start = Math.max(start, nextStart(words, r.to));
    else if (r.to >= end - EPS) end = Math.min(end, prevEnd(words, r.from));
    else added.push({ start: r.from, end: r.to, text: textOf(words, r), why: EDITOR_CUT_WHY });
  }
  // Nothing left (his words changed since he cut them): the piece is joined as the line finder chose it.
  if (end - start <= EPS) return piece;
  const kept = (piece.cutouts ?? []).filter((c) => c.end > start && c.start < end);
  const cutouts = [...kept, ...added].sort((a, b) => a.start - b.start);
  return { ...piece, start, end, cutouts };
}

/**
 * story: { lines, pieces: [{ takeId, start, end, lineIds, cutouts }], ... } (story-plan.js, transcript clock);
 * wordCuts: takePlan.wordCuts ([{ takeId, ranges: [{ firstWord, lastWord, from, to }] }]); wordsByTake: { [takeId]:
 * [{ text, start, end }] } (the saved words: an edge snaps to the next or previous word, a cut-out is named by its words).
 */
export function withWordCuts(story, wordCuts, wordsByTake = {}) {
  if (!wordCuts?.length) return story;
  const rangesOf = new Map(wordCuts.map((x) => [x.takeId, [...x.ranges].sort((a, b) => a.from - b.from)]));
  return { ...story, pieces: story.pieces.map((p) => cutPiece(p, rangesOf.get(p.takeId) ?? [], wordsByTake[p.takeId] ?? null)) };
}
