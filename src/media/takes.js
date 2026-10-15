// His recorded takes against the script (AI Edit plan, stage 4). Every attempt at every point is
// found in each take's transcript — he may say a line twice in one file, or record one shot per
// file — and scored from the transcript and the take's sound alone: did he say all of it, did he
// finish it, did he stumble, restart or say "sorry", was his pace natural. Nothing here looks at
// his face (his choice of 15 Oct: takes are chosen from the transcript only).
import { normToken, similar } from './align.js';

const MATCH = 2;
const MISS = -1; // a point's word not said, or a said word that is not the point's
// An attempt says at least this share of the point's words; fewer is a false start.
export const MIN_COVERAGE = 0.6;
const MAX_ATTEMPTS = 4; // per point per take
const FILLERS = new Set(['um', 'umm', 'uh', 'uhh', 'uhm', 'hmm', 'sorry', 'oops', 'wait', 'again', 'dobara', 'retake', 'cut']);
const RESTARTS = [['ek', 'second'], ['phir', 'se'], ['one', 'more', 'time'], ['let', 'me', 'start'], ['start', 'again']];
const LONG_GAP = 1.2; // seconds of silence inside a line: the thread was lost
// A point's first or last words the recogniser misheard ("Claude" heard as "klaud") are still his:
// said words right next to the attempt (closer than this) take their place, so no cut drops them.
const EDGE_GAP = 0.6;
// His natural pace in words a second (171 words in about 66 s on 15 Oct ≈ 2.6).
export const PACE = Object.freeze({ low: 1.9, high: 3.4 });
// Saying the whole line matters most; a stumble (a filler, a repeat, a lost thread) is plainly heard, so it weighs
// more than a cut between takes of the same set-up (src/media/take-choice.js).
export const WEIGHTS = Object.freeze({ coverage: 0.45, ended: 0.1, fluency: 0.3, pace: 0.1, sound: 0.05 });

/** A text's words as compared ({ text, n }); words that are only punctuation are left out. */
export const scriptTokens = (text) => String(text).split(/\s+/).filter(Boolean).map((t) => ({ text: t, n: normToken(t) })).filter((t) => t.n);
/** Transcript words as compared ({ text, start, end, n }). */
export const saidTokens = (words) => words.map((w) => ({ ...w, n: normToken(w.text) })).filter((w) => w.n && Number.isFinite(w.start));

/**
 * The best local alignment of a point's tokens inside the said words (Smith–Waterman). Words in
 * `used` (attempts already found) are walls an alignment cannot cross. Returns { score, from, to,
 * pairs: [[pointIndex, saidIndex]] } (said indices, inclusive) or null.
 */
export function localAlign(point, said, used = new Set()) {
  const S = point.length;
  const T = said.length;
  if (!S || !T) return null;
  const H = Array.from({ length: S + 1 }, () => new Float64Array(T + 1));
  let best = { score: 0, i: 0, j: 0 };
  for (let i = 1; i <= S; i += 1) {
    for (let j = 1; j <= T; j += 1) {
      if (used.has(j - 1)) continue; // stays 0: a wall
      const diag = similar(point[i - 1].n, said[j - 1].n) ? H[i - 1][j - 1] + MATCH : 0;
      const v = Math.max(0, diag, H[i - 1][j] + MISS, H[i][j - 1] + MISS);
      H[i][j] = v;
      if (v > best.score) best = { score: v, i, j };
    }
  }
  if (best.score <= 0) return null;
  const pairs = [];
  let { i, j } = best;
  while (i > 0 && j > 0 && H[i][j] > 0) {
    if (similar(point[i - 1].n, said[j - 1].n) && H[i][j] === H[i - 1][j - 1] + MATCH) {
      pairs.unshift([i - 1, j - 1]);
      i -= 1;
      j -= 1;
    } else if (H[i][j] === H[i - 1][j] + MISS) i -= 1;
    else j -= 1;
  }
  return pairs.length ? { score: best.score, from: pairs[0][1], to: pairs.at(-1)[1], pairs } : null;
}

/** An attempt widened over the said words that stand for its unmatched first and last words. */
function widen(a, point, said, used) {
  let { from, to } = a;
  const close = (j, k) => said[k].start - said[j].end < EDGE_GAP;
  for (let k = a.pairs[0][0]; k > 0 && from > 0 && !used.has(from - 1) && close(from - 1, from); k -= 1) from -= 1;
  for (let k = point.length - 1 - a.pairs.at(-1)[0]; k > 0 && to < said.length - 1 && !used.has(to + 1) && close(to, to + 1); k -= 1) to += 1;
  return { ...a, from, to, core: [a.from, a.to] };
}

/** Every attempt at a point in one take's said words, in the order he said them. */
export function attemptsIn(point, said) {
  const used = new Set();
  const out = [];
  for (let k = 0; k < MAX_ATTEMPTS; k += 1) {
    const found = localAlign(point, said, used);
    if (!found || found.pairs.length / point.length < MIN_COVERAGE) break;
    const a = widen(found, point, said, used);
    for (let j = a.from; j <= a.to; j += 1) used.add(j);
    out.push(a);
  }
  return out.sort((x, y) => x.from - y.from);
}

/** How many times a run of 1–3 words is said twice in a row ("police ko police ko"). */
function repeats(words) {
  let n = 0;
  for (let j = 0; j < words.length; j += 1) {
    for (let len = 1; len <= 3; len += 1) {
      const a = words.slice(j, j + len).map((w) => w.n).join(' ');
      if (j + 2 * len <= words.length && a === words.slice(j + len, j + 2 * len).map((w) => w.n).join(' ')) {
        n += 1;
        break;
      }
    }
  }
  return n;
}

const restartsIn = (words) => {
  const s = ` ${words.map((w) => w.n).join(' ')} `;
  return RESTARTS.filter((r) => s.includes(` ${r.join(' ')} `)).length;
};

/** Runs of said words inside an attempt that are not the point's (3 or more, fillers aside): what he added. */
export function addedRuns(attempt, said) {
  const paired = new Set(attempt.pairs.map(([, j]) => j));
  const runs = [];
  let run = [];
  const flush = () => {
    const words = run.filter((j) => !FILLERS.has(said[j].n));
    if (words.length >= 3) runs.push({ from: run[0], to: run.at(-1), text: run.map((j) => said[j].text).join(' '), start: said[run[0]].start, end: said[run.at(-1)].end });
    run = [];
  };
  const [lo, hi] = attempt.core ?? [attempt.from, attempt.to];
  for (let j = lo; j <= hi; j += 1) {
    if (paired.has(j)) flush();
    else run.push(j);
  }
  flush();
  return runs;
}

/**
 * An attempt's score (0–1) and why: { score, coverage, ended, fluency, pace, wps, fillers, repeats,
 * gaps, added: [runs], start, end }. `sound`: the take's { clipped } (from its true peak), or null.
 */
export function scoreAttempt(attempt, point, said, sound = null) {
  const words = said.slice(attempt.from, attempt.to + 1);
  const paired = new Set(attempt.pairs.map(([, j]) => j));
  const [lo, hi] = attempt.core ?? [attempt.from, attempt.to];
  const extra = said.slice(lo, hi + 1).filter((_, k) => !paired.has(lo + k));
  const fillers = extra.filter((w) => FILLERS.has(w.n)).length + restartsIn(words);
  const reps = repeats(words);
  const gaps = words.slice(1).filter((w, k) => w.start - words[k].end > LONG_GAP).length;
  const coverage = attempt.pairs.length / point.length;
  // Finished: its last word was heard, or a word right after the attempt stands for it.
  const ended = attempt.pairs.some(([i]) => i === point.length - 1) || attempt.to > hi;
  const start = words[0].start;
  const end = Number.isFinite(words.at(-1).end) ? words.at(-1).end : words.at(-1).start + 0.3;
  const wps = words.length / Math.max(0.3, end - start);
  const off = wps < PACE.low ? PACE.low - wps : wps > PACE.high ? wps - PACE.high : 0;
  const pace = Math.max(0, 1 - off / 1.5);
  const added = addedRuns(attempt, said);
  const fluency = Math.max(0, 1 - 0.3 * fillers - 0.25 * reps - 0.2 * gaps - 0.05 * Math.max(0, extra.length - fillers - added.reduce((t, r) => t + (r.to - r.from + 1), 0)));
  const soundOk = sound?.clipped ? 0.3 : 1;
  const score = WEIGHTS.coverage * coverage + WEIGHTS.ended * (ended ? 1 : 0) + WEIGHTS.fluency * fluency + WEIGHTS.pace * pace + WEIGHTS.sound * soundOk;
  const r3 = (x) => Math.round(x * 1000) / 1000;
  return { score: r3(score), coverage: r3(coverage), ended, fluency: r3(fluency), pace: r3(pace), wps: Math.round(wps * 10) / 10, fillers, repeats: reps, gaps, added, start, end };
}

/**
 * Every attempt at every point in every take, scored: [{ sceneId, takeId, from, to, pairs, ...score }].
 * takes: [{ id, words: transcript words on the take's clock, sound? }].
 */
export function findAttempts(scenes, takes) {
  return takes.flatMap((take) => {
    const said = saidTokens(take.words);
    return scenes.flatMap((scene) => {
      const point = scriptTokens(scene.narration);
      return attemptsIn(point, said).map((a) => ({ sceneId: scene.id, takeId: take.id, from: a.from, to: a.to, core: a.core, pairs: a.pairs, ...scoreAttempt(a, point, said, take.sound ?? null) }));
    });
  });
}
