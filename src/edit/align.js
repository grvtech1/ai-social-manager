// Where a take says a line: every telling of a script line in a take's words, found by local alignment (a line can be
// said several times in one take: a false start, a retake), scored by how much of the line each telling holds.
// Words he added inside a telling (a slip like "case ka case", a filler) are kept apart as `inserted`.
import { tokenSim } from './tokens.js';

const MATCH = 2; // per line word heard (times its similarity)
const SKIP_LINE = -1; // a line word not heard
const EXTRA_WORD = -0.7; // a heard word not in the line (cheaper: fillers and slips are common)
export const MIN_SIM = 0.6;

/**
 * Every telling of `line` (its tokens) in `words` ([{ t (token), s, e, score? }], one take, in time order):
 * [{ i0, i1, start, end, coverage (0–1, weighted by similarity), pairs: [[lineIdx, wordIdx]], inserted: [wordIdx] }],
 * best first, at most `max`, each at least `minCoverage` of the line. Found one by one: each telling's words are
 * then taken out of the search.
 */
export function findTellings(lineTokens, words, { minCoverage = 0.5, max = 4, maxGap = 2.5 } = {}) {
  const n = lineTokens.length;
  const used = new Uint8Array(words.length);
  const found = [];
  if (!n || !words.length) return found;
  // How alike each line word is to each heard word: measured once, used by every round.
  const sims = likeness(lineTokens, words);
  for (let round = 0; round < max; round += 1) {
    const aligned = localAlign(sims, words.length, used);
    if (!aligned) break;
    // A telling does not run across a long silence: a word matched seconds later belongs to another sentence.
    const best = { ...aligned, pairs: denseRun(aligned.pairs, words, maxGap) };
    const coverage = best.pairs.reduce((s, [, , sim]) => s + sim, 0) / n;
    if (coverage < minCoverage) break;
    const [, i0] = best.pairs[0];
    const [, i1] = best.pairs[best.pairs.length - 1];
    const matched = new Set(best.pairs.map(([, w]) => w));
    const inserted = [];
    for (let w = i0; w <= i1; w += 1) if (!matched.has(w)) inserted.push(w);
    // Heard words where the line also has words not heard are most likely those words misheard ("partner CJ" for
    // "personal cheez"): a substitution, kept. Only heard words with nothing of the line missing beside them are added.
    const misheard = new Set();
    for (let k = 1; k < best.pairs.length; k += 1) {
      const [l0, w0] = best.pairs[k - 1];
      const [l1, w1] = best.pairs[k];
      if (l1 - l0 > 1 && w1 - w0 > 1) for (let w = w0 + 1; w < w1; w += 1) misheard.add(w);
    }
    found.push({ i0, i1, start: words[i0].s, end: words[i1].e, coverage: Math.round(coverage * 1000) / 1000, pairs: best.pairs.map(([l, w]) => [l, w]), inserted, misheard: inserted.filter((w) => misheard.has(w)) });
    for (let w = i0; w <= i1; w += 1) used[w] = 1;
  }
  return found.sort((a, b) => b.coverage - a.coverage || a.start - b.start);
}

/** One row per line word: how alike it is to each heard word. A take says few different words, so each is asked once. */
function likeness(lineTokens, words) {
  const ids = new Map();
  const id = new Int32Array(words.length);
  for (let j = 0; j < words.length; j += 1) {
    if (!ids.has(words[j].t)) ids.set(words[j].t, ids.size);
    id[j] = ids.get(words[j].t);
  }
  const different = [...ids.keys()];
  return lineTokens.map((t) => {
    const alike = different.map((word) => tokenSim(t, word));
    const row = new Float64Array(words.length);
    for (let j = 0; j < words.length; j += 1) row[j] = alike[id[j]];
    return row;
  });
}

/** The matched words split where two follow more than `maxGap` s apart: the part with the most matched words. */
function denseRun(pairs, words, maxGap) {
  const runs = [[pairs[0]]];
  for (let k = 1; k < pairs.length; k += 1) {
    const gap = words[pairs[k][1]].s - words[pairs[k - 1][1]].e;
    if (gap > maxGap) runs.push([pairs[k]]);
    else runs[runs.length - 1].push(pairs[k]);
  }
  return runs.reduce((best, r) => (r.length > best.length ? r : best), runs[0]);
}

/** Smith-Waterman of the line (its similarity rows `sims`) against the take's words not yet used: the best local alignment, or null. */
function localAlign(sims, m, used) {
  const n = sims.length;
  const H = new Float64Array((n + 1) * (m + 1));
  const from = new Uint8Array((n + 1) * (m + 1)); // 1 diagonal, 2 up (line word skipped), 3 left (extra heard word)
  const at = (i, j) => i * (m + 1) + j;
  let bestScore = 0;
  let bestAt = -1;
  for (let i = 1; i <= n; i += 1) {
    for (let j = 1; j <= m; j += 1) {
      if (used[j - 1]) { H[at(i, j)] = 0; continue; }
      const sim = sims[i - 1][j - 1];
      const diag = H[at(i - 1, j - 1)] + (sim >= MIN_SIM ? MATCH * sim : -1);
      const up = H[at(i - 1, j)] + SKIP_LINE;
      const left = H[at(i, j - 1)] + EXTRA_WORD;
      let h = 0;
      let f = 0;
      if (diag > h) { h = diag; f = 1; }
      if (up > h) { h = up; f = 2; }
      if (left > h) { h = left; f = 3; }
      H[at(i, j)] = h;
      from[at(i, j)] = f;
      if (h > bestScore) { bestScore = h; bestAt = at(i, j); }
    }
  }
  if (bestAt < 0) return null;
  const pairs = [];
  let i = Math.floor(bestAt / (m + 1));
  let j = bestAt % (m + 1);
  while (i > 0 && j > 0 && H[at(i, j)] > 0) {
    const f = from[at(i, j)];
    if (f === 1) {
      const sim = sims[i - 1][j - 1];
      if (sim >= MIN_SIM) pairs.push([i - 1, j - 1, sim]);
      i -= 1;
      j -= 1;
    } else if (f === 2) i -= 1;
    else if (f === 3) j -= 1;
    else break;
  }
  pairs.reverse();
  return pairs.length ? { score: bestScore, pairs } : null;
}
