// P(better) for an experiment (editor plan Phase 4.3): which variant is better, and how sure, with the video as the
// unit. A rate (shares per view, follows per reach, skips) is taken per video from its counts and pulled toward the
// rate of all the experiment's videos by PRIOR_TRIALS views' worth of evidence (empirical-Bayes shrinkage), so a video
// with 20 views cannot swing the result; an average (avg % viewed) is taken per video as it is. The two variants are
// then compared by a Bayesian bootstrap over their videos (Rubin 1981: each draw weighs the videos by Dirichlet(1)
// weights): P(better) is the share of draws in which the second variant comes out ahead. Pooling every viewer of a
// variant instead (a plain beta-binomial) lets one video that took off decide it, and claims far more certainty than
// four videos give. Seeded: the same numbers always give the same answer.

export const PRIOR_TRIALS = 10;
export const DRAWS = 4000;
// Metrics where less is better.
const LOWER_IS_BETTER = new Set(['skip_rate']);

// Rates and what they count: [successes, trials] from a post's raw values.
const COUNTS = {
  shares_per_1k_views: (r) => [r.shares, r.views],
  shares_per_1k_reach: (r) => [r.shares, r.reach],
  saved_per_1k_reach: (r) => [r.saved, r.reach],
  follows_per_1k_reach: (r) => [r.follows, r.reach],
  subs_per_1k_engaged: (r) => [r.subscribersGained, r.engagedViews],
  engaged_view_rate: (r) => [r.engagedViews, r.views],
  skip_rate: (r) => [Number.isFinite(r.reels_skip_rate) && Number.isFinite(r.views) ? Math.round((r.reels_skip_rate / 100) * r.views) : undefined, r.views],
};

export const lowerIsBetter = (metric) => LOWER_IS_BETTER.has(metric);

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Each post's value for `metric`: a rate shrunk toward the pooled rate of all `posts` (both variants), or the
 * reported value for an average. Posts with no usable numbers are left out. [{ value }] in the order given.
 */
export function videoValues(posts, metric, valueOf) {
  const counts = COUNTS[metric];
  if (!counts) return posts.map((p) => ({ post: p, value: valueOf(p) })).filter((x) => Number.isFinite(x.value));
  const pairs = posts.map((p) => ({ post: p, c: counts(p.raw ?? {}) })).filter((x) => Number.isFinite(x.c[0]) && Number.isFinite(x.c[1]) && x.c[1] > 0 && x.c[0] >= 0);
  const pooled = pairs.reduce((acc, x) => ({ s: acc.s + Math.min(x.c[0], x.c[1]), n: acc.n + x.c[1] }), { s: 0, n: 0 });
  const m = pooled.n > 0 ? pooled.s / pooled.n : 0;
  return pairs.map((x) => ({ post: x.post, value: (Math.min(x.c[0], x.c[1]) + m * PRIOR_TRIALS) / (x.c[1] + PRIOR_TRIALS) }));
}

/** Dirichlet(1)-weighted mean of xs (one draw of a Bayesian bootstrap). */
function drawMean(xs, rnd) {
  let total = 0;
  let sum = 0;
  for (const x of xs) {
    const w = -Math.log(1 - rnd()); // Exp(1): normalised, Dirichlet(1, ..., 1)
    total += w;
    sum += w * x;
  }
  return sum / total;
}

/**
 * P(the second variant is better than the first) from their per-video values a and b, for `metric` (less is better
 * for a skip rate): { pBetter, draws }, or null when a side has fewer than two videos (one video has no spread: it
 * would always say 0 or 1).
 */
export function pBetter(a, b, metric, { draws = DRAWS, seed = 7 } = {}) {
  if (a.length < 2 || b.length < 2) return null;
  const rnd = mulberry32(seed);
  const sign = lowerIsBetter(metric) ? -1 : 1;
  let ahead = 0;
  for (let i = 0; i < draws; i += 1) {
    const d = sign * (drawMean(b, rnd) - drawMean(a, rnd));
    if (d > 0) ahead += 1;
    else if (d === 0) ahead += 0.5;
  }
  return { pBetter: Math.round((ahead / draws) * 1000) / 1000, draws };
}

// Draws for the nNeeded simulation: fewer than DRAWS (which is for the final pBetter answer) since
// nNeeded averages K resamples and only needs to know when it crossed a threshold, not the exact value.
const N_NEEDED_DRAWS = 800;

/** Raw Bayesian bootstrap on plain value arrays (no empirical Bayes shrinkage). Used by nNeeded. */
function rawPBetter(aVals, bVals, sign, seed) {
  const rnd = mulberry32(seed >>> 0);
  let ahead = 0;
  for (let i = 0; i < N_NEEDED_DRAWS; i += 1) {
    const d = sign * (drawMean(bVals, rnd) - drawMean(aVals, rnd));
    if (d > 0) ahead += 1;
    else if (d === 0) ahead += 0.5;
  }
  return ahead / N_NEEDED_DRAWS;
}

/**
 * How many more videos per side are needed before pBetter can reach `target` (default 0.9)?
 *
 * Takes the same plain-number arrays that pBetter takes (i.e. the `.map(x => x.value)` output of
 * videoValues, same as the caller in learning.js uses). Simulates by bootstrapping: draws N
 * additional values per side from each side's empirical distribution and averages pBetter over K
 * resamples.
 *
 * Returns 0 when already at target, a positive integer (the minimum N that reached the target),
 * or null when the input is too small (< 2 per side) or the target was not reached within maxN.
 *
 * "Simulate with the same model" — uses the same Bayesian bootstrap as pBetter; no stats library.
 */
export function nNeeded(aVals, bVals, metric, { target = 0.9, maxN = 100, seed = 11 } = {}) {
  if (aVals.length < 2 || bVals.length < 2) return null;
  const sign = lowerIsBetter(metric) ? -1 : 1;
  // Check current confidence using the raw bootstrap (same model, same plain-value convention).
  if (rawPBetter(aVals, bVals, sign, 7) >= target) return 0;

  const rnd = mulberry32(seed);
  const pick = (arr) => arr[Math.floor(rnd() * arr.length)];
  const K = 12; // resamples per N — enough for a stable average without being expensive

  for (let n = 1; n <= maxN; n += 1) {
    let pSum = 0;
    for (let k = 0; k < K; k += 1) {
      const extA = [...aVals, ...Array.from({ length: n }, () => pick(aVals))];
      const extB = [...bVals, ...Array.from({ length: n }, () => pick(bVals))];
      pSum += rawPBetter(extA, extB, sign, seed + k);
    }
    if (pSum / K >= target) return n;
  }
  return null; // could not reach target within maxN additional videos per side
}
