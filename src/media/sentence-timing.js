// Pause-anchored sentence timing for own-recording Hinglish scripts.
// No speech recognition: sentence boundaries are matched to measured pauses by
// dynamic programming, so captions follow the voice rather than word-count proportions.

const wds = (t) => String(t).split(/\s+/).filter(Boolean);
/**
 * How long a word takes to say, relative to others: its characters plus a per-word beat (as
 * timeChunks weighs caption chunks). Tried on a real recording, a floor for very short words
 * ("A, B ya C?") moved two scene boundaries to the wrong pause, so there is none: letters read
 * out slowly are better written the way they are said ("A… B… ya C?"), one pause per sentence.
 */
const wordWeight = (w) => w.length + 2;
const sentenceWeight = (s) => wds(s).reduce((a, w) => a + wordWeight(w), 0);

/**
 * Split narration into sentence strings, splitting after . ! ? or … that are followed
 * by whitespace or end of string (numeric dots like "3.5" are never split).
 * Words of all sentences concatenated in order equal the narration's whitespace-split words.
 */
export function sentencesOf(narration) {
  const text = String(narration ?? '').trim();
  if (!text) return [];
  const parts = [];
  let rest = text;
  while (rest) {
    const m = rest.match(/^(.*?[.!?…])(?=\s|$)([\s\S]*)/u);
    if (!m) { parts.push(rest.trim()); break; }
    const s = m[1].trim();
    if (s) parts.push(s);
    rest = m[2].trim();
  }
  return parts.filter(Boolean);
}

/**
 * Pauses from one or more measurements as one ordered list, overlapping or touching ones
 * joined. The raw track and the cleaned track each miss pauses the other finds (short gaps
 * vanish under the cleaned track's lower threshold), so sentence timing looks at both.
 */
export function mergePauses(...sets) {
  const all = sets.flat().filter(([s, e]) => Number.isFinite(s) && Number.isFinite(e) && e > s).sort((a, b) => a[0] - b[0]);
  return all.reduce((out, [s, e]) => {
    const last = out.at(-1);
    return last && s <= last[1] ? [...out.slice(0, -1), [last[0], Math.max(last[1], e)]] : [...out, [s, e]];
  }, []);
}

/** Speech runs = complement of clipped pauses within [start, end]. */
function speechRuns(start, end, sortedPauses) {
  const runs = [];
  let cursor = start;
  for (const [ps, pe] of sortedPauses) {
    if (ps > cursor + 1e-9) runs.push([cursor, ps]);
    cursor = Math.max(cursor, pe);
  }
  if (cursor < end - 1e-9) runs.push([cursor, end]);
  return runs;
}

/** Total speech seconds in [t1, t2] given speech runs. */
function speechInRange(t1, t2, runs) {
  return runs.reduce((a, [s, e]) => a + Math.max(0, Math.min(e, t2) - Math.max(s, t1)), 0);
}

/**
 * DP over (nextSentence, lastUsedPause) states.
 * Each transition (from, pi) → (to, q) closes a stretch of sentences from..to-1 using pause q.
 * @returns {{ par, bestState }}
 */
function runDP({ n, m, runStart, runEnd, interiorPauses, runs, totalSpeech, weights, totalWeight }) {
  const INF = 1e18;
  // dp[from][pi+1]: min cost reaching state (nextFrom=from, lastPause=pi)
  const dp = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(INF));
  const par = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(null));
  dp[0][0] = 0; // initial: from=0, pi=-1 (index 0)
  const prevEnd = (pi) => pi < 0 ? runStart : interiorPauses[pi][1];
  const sc = (t1, t2, fS, tS, cpi) => {
    const sw = weights.slice(fS, tS).reduce((a, b) => a + b, 0);
    const exp = totalSpeech * sw / totalWeight;
    const act = speechInRange(t1, t2, runs);
    let c = ((act - exp) / (0.35 + 0.25 * exp)) ** 2 + 1.5 * (tS - fS - 1);
    if (cpi >= 0) c -= 0.5 * Math.min((interiorPauses[cpi][1] - interiorPauses[cpi][0]) / 0.6, 1);
    return c;
  };
  for (let from = 0; from < n; from++) {
    for (let pi = -1; pi < m; pi++) {
      const base = dp[from][pi + 1];
      if (base >= INF) continue;
      const t1 = prevEnd(pi);
      for (let to = from + 1; to < n; to++) {
        for (let q = pi + 1; q < m; q++) {
          const c = base + sc(t1, interiorPauses[q][0], from, to, q);
          if (c < dp[to][q + 1]) { dp[to][q + 1] = c; par[to][q + 1] = [from, pi]; }
        }
      }
    }
  }
  let best = INF;
  let bestState = [0, -1];
  for (let from = 0; from <= n; from++) {
    for (let pi = -1; pi < m; pi++) {
      const base = dp[from][pi + 1];
      if (base >= INF) continue;
      const fc = from < n ? base + sc(prevEnd(pi), runEnd, from, n, -1) : base;
      if (fc < best) { best = fc; bestState = [from, pi]; }
    }
  }
  return { par, bestState };
}

/** Reconstruct sentence spans from DP backtrack path. */
function buildSpans({ n, runStart, runEnd, interiorPauses, weights, par, bestState }) {
  const [finalFrom, finalPi] = bestState;
  const path = [[finalFrom, finalPi]];
  let [f, p] = [finalFrom, finalPi];
  while (f > 0 || p >= 0) {
    const prev = par[f][p + 1];
    if (!prev) break;
    [f, p] = prev;
    path.unshift([f, p]);
  }
  const spans = new Array(n).fill(null);
  const assign = (from, to, t1, t2) => {
    const sw = weights.slice(from, to).reduce((a, b) => a + b, 0) || 1;
    let t = t1;
    for (let s = from; s < to; s++) {
      const d = (t2 - t1) * weights[s] / sw;
      spans[s] = { start: t, end: t + d };
      t = spans[s].end;
    }
  };
  for (let k = 0; k + 1 < path.length; k++) {
    const [from, pi] = path[k];
    const [to, q] = path[k + 1];
    assign(from, to, pi < 0 ? runStart : interiorPauses[pi][1], interiorPauses[q][0]);
  }
  const [lf, lp] = path.at(-1);
  assign(lf, n, lp < 0 ? runStart : interiorPauses[lp][1], runEnd);
  return spans;
}

/**
 * Time each sentence in the window [start, end] anchored to measured pauses.
 * Returns [{ start, end }, ...] one span per sentence, or null when there is no speech.
 * Inputs are not mutated.
 */
export function alignSentences({ sentences, start, end, pauses }) {
  if (!sentences?.length) return null;
  const sorted = mergePauses(pauses.map(([s, e]) => [Math.max(s, start), Math.min(e, end)]).filter(([s, e]) => e > s + 1e-9));
  const runs = speechRuns(start, end, sorted);
  const totalSpeech = runs.reduce((a, [s, e]) => a + (e - s), 0);
  if (totalSpeech < 0.15) return null;
  const runStart = runs[0][0];
  const runEnd = runs.at(-1)[1];
  const n = sentences.length;
  if (n === 1) return [{ start: runStart, end: runEnd }];
  const interiorPauses = sorted.filter(([s, e]) => s >= runStart - 1e-9 && e <= runEnd + 1e-9);
  const weights = sentences.map(sentenceWeight);
  const totalWeight = weights.reduce((a, b) => a + b, 0) || 1;
  const { par, bestState } = runDP({ n, m: interiorPauses.length, runStart, runEnd, interiorPauses, runs, totalSpeech, weights, totalWeight });
  const spans = buildSpans({ n, runStart, runEnd, interiorPauses, weights, par, bestState });
  // A sentence without a span, or one that runs backwards, would put NaN or reversed times into
  // the captions: no timing is better (the caller falls back to word-count timing).
  return spans.every((s) => s && Number.isFinite(s.start) && s.end >= s.start) ? spans : null;
}

/** Per-word times for one sentence within its span, in proportion to each word's weight. */
function wordTimesForSentence(sentence, span) {
  const ws = wds(sentence);
  if (!ws.length) return [];
  const ww = ws.map(wordWeight);
  const total = ww.reduce((a, b) => a + b, 0) || 1;
  let t = span.start;
  return ws.map((text, i) => {
    const d = (span.end - span.start) * ww[i] / total;
    const entry = { text, start: t, end: t + d };
    t = entry.end;
    return entry;
  });
}

/**
 * Per-word times for a narration, using pause-anchored sentence spans.
 * Returns [{ text, start, end }, ...] in script order, or null when alignSentences returns null.
 */
export function sentenceWordTimes({ narration, start, end, pauses }) {
  const sentences = sentencesOf(narration);
  if (!sentences.length) return null;
  const spans = alignSentences({ sentences, start, end, pauses });
  if (!spans) return null;
  return sentences.flatMap((sent, i) => wordTimesForSentence(sent, spans[i]));
}

/**
 * Align multiple scenes across the whole recording without scene markers.
 * Succeeds only when every boundary between two scenes is matched to a pause.
 * Returns { bounds, words } where bounds are midpoints of the matched scene-boundary pauses,
 * and words is a per-scene array of word times. Returns null on failure.
 */
export function alignScenes({ scenes, total, pauses }) {
  if (!scenes?.length || scenes.length < 2) return null;
  const perScene = scenes.map(sc => sentencesOf(sc.narration));
  const allSentences = perScene.flat();
  if (!allSentences.length) return null;
  const allSpans = alignSentences({ sentences: allSentences, start: 0, end: total, pauses });
  if (!allSpans) return null;
  const offsets = perScene.reduce((acc, sc) => [...acc, acc.at(-1) + sc.length], [0]);
  const bounds = [];
  for (let i = 0; i + 1 < scenes.length; i++) {
    const k = offsets[i + 1];
    if (k <= 0 || k >= allSpans.length) return null;
    const prevEnd = allSpans[k - 1].end;
    const nextStart = allSpans[k].start;
    if (nextStart <= prevEnd + 1e-9) return null; // not matched to a pause
    bounds.push((prevEnd + nextStart) / 2);
  }
  const words = scenes.map((sc, i) =>
    perScene[i].flatMap((sent, k) => wordTimesForSentence(sent, allSpans[offsets[i] + k]))
  );
  return { bounds, words };
}
