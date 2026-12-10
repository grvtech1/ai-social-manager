// Pure: whether saved word indices still name the same words of a take. One tolerance for every word edit check (the
// editor's word cuts and inserts, the join's cut-outs, the carry onto a new plan).

/** s: how far a saved time may be from its word's time and still be that word. */
export const SAME_TIME = 1e-3;

/** Whether saved word indices still name the same words: both exist and the saved times are still theirs (within SAME_TIME). */
export function fitsWords(words, firstWord, lastWord, from, to) {
  const a = words?.[firstWord];
  const b = words?.[lastWord];
  return Boolean(a && b) && Math.abs(a.start - from) <= SAME_TIME && Math.abs(b.end - to) <= SAME_TIME;
}
