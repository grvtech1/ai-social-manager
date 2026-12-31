// When one kind of video may be called better than another: one rule for the server and the pages. Pure: no DOM, no
// database, no clock, and always the same answer for the same numbers.
//
// The two sides' typical (median) videos are compared by resampling each side's videos (a bootstrap, seeded). A side is
// named only with CLAIM_PER_SIDE videos on each, when it comes out ahead in SUPPORT of the draws, the 90% range of the
// difference lies wholly on its side of zero, and the two typical numbers still differ as they are shown.

export const CLAIM_PER_SIDE = 8;
export const SUPPORT = 0.95;
/** A stored verdict that carries another name is from an older rule and is worked out again before it is shown. */
export const CLAIM_METHOD = 'typical-2';
const DRAWS = 2000;
const SEED = 42;
const MAX_EXACT = 80; // the rank test is counted exactly, up to this many videos

export const MIN_EXPOSURE = 100;

// What a watch number is a share of: the raw counts to try, in order.
export const WATCH_SHARES = Object.freeze({
  skip_rate: [['reels_skip_rate', 'views']],
  avg_view_pct: [['averageViewPercentage', 'views'], ['ig_reels_avg_watch_time', 'views'], ['fb_reels_avg_watch_time', 'views'], ['fb_reels_avg_watch_time', 'plays']],
  averageViewPercentage: [['averageViewPercentage', 'views']],
  stayedToWatchPct: [['stayedToWatchPct', 'shownInFeed'], ['stayedToWatchPct', 'views']],
});

/**
 * How many a share was taken from: the count read close to it (`bottoms`, collect.js), else the count in the same
 * reading. null = the share is there and no such count; undefined = the post has no raw reading of it at all.
 */
export function exposureIn(post, pairs) {
  let none;
  for (const [top, bottom] of pairs) {
    if (post.raw?.[top] === undefined) continue;
    none = null;
    const key = `${top}/${bottom}`;
    const value = post.bottoms && key in post.bottoms ? post.bottoms[key] : post.raw[bottom];
    if (Number.isFinite(value)) return value;
  }
  return none;
}

export function median(values) {
  if (!values.length) return null;
  const sorted = values.toSorted((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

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

/** median(b) − median(a) in each draw, sorted, and how many draws b came out ahead, counted in halves (a tie is one). */
function resample(a, b, lower) {
  const rnd = mulberry32(SEED);
  const pick = (values) => Array.from({ length: values.length }, () => values[Math.floor(rnd() * values.length)]);
  const diffs = Array.from({ length: DRAWS }, () => {
    const second = median(pick(b));
    return second - median(pick(a));
  });
  const halves = diffs.reduce((sum, d) => sum + (d === 0 ? 1 : (d < 0) === lower ? 2 : 0), 0);
  return { diffs: diffs.toSorted((x, y) => x - y), halves };
}

/** Which of two sorted sides is resampled first: the same whichever way round they are given. */
const firstOf = (a, b) => a.length - b.length || a.reduce((found, x, i) => found || x - b[i], 0);

/** The difference b − a with its 90% range, and the share of draws b is ahead in. Swapping a and b mirrors it exactly. */
function effect(a, b, lower) {
  const [x, y] = [a, b].map((values) => values.toSorted((p, q) => p - q));
  const order = firstOf(x, y);
  const [first, second] = order > 0 ? [y, x] : [x, y];
  const { diffs, halves } = resample(first, second, lower);
  const low = diffs[Math.floor(DRAWS * 0.05)];
  const high = diffs[Math.floor(DRAWS * 0.95)];
  const point = median(second) - median(first);
  if (order === 0) return { interval: { low: Math.min(low, 0 - high), high: Math.max(high, 0 - low), point: 0 }, support: 0.5 };
  if (order < 0) return { interval: { low, high, point }, support: halves / (2 * DRAWS) };
  return { interval: { low: 0 - high, high: 0 - low, point: 0 - point }, support: (2 * DRAWS - halves) / (2 * DRAWS) };
}

/**
 * Side `a` against side `b`, one number per video. `lower` = less is better (skips); `decimals` = how the number is shown;
 * `floor` = under this typical number on both sides nobody sees the platform. `leader` is 0 (a) or 1 (b) only when it may
 * be said; else `reason` is 'few' | 'unseen' | 'unclear' | 'rounds'. `support` (the share of draws b is ahead in) is a
 * diagnostic, not a chance of winning.
 */
export function claim(a, b, { lower = false, decimals = 0, floor = null } = {}) {
  const medians = [median(a), median(b)];
  if (Math.min(a.length, b.length) < CLAIM_PER_SIDE) return { medians, interval: null, support: null, leader: null, reason: 'few' };
  const { interval, support } = effect(a, b, lower);
  const leader = support >= 0.5 ? 1 : 0;
  const reason = (() => {
    if (floor !== null && medians.every((m) => !(m >= floor))) return 'unseen';
    // b − a is above zero when b has the larger number: the right side of zero depends on who leads and which way is better.
    const positive = (leader === 1) !== lower;
    const oneSide = positive ? interval.low > 0 : interval.high < 0;
    if ((leader === 1 ? support : 1 - support) < SUPPORT || !oneSide) return 'unclear';
    const [mine, other] = [medians[leader], medians[1 - leader]].map((m) => (decimals === 1 ? m.toFixed(1) : Math.round(m * 10 ** decimals))).map(Number); // as the screens print it
    return (lower ? mine < other : mine > other) ? null : 'rounds';
  })();
  return { medians, interval, support, leader: reason ? null : leader, reason };
}

/** The two-sided exact rank test (Mann-Whitney), with shared places for equal numbers; null past MAX_EXACT videos. */
function rankTest(a, b) {
  const n = a.length + b.length;
  if (!a.length || !b.length || n > MAX_EXACT) return null;
  const all = [...a, ...b].toSorted((x, y) => x - y);
  // Twice the shared place of each number, so every sum is a whole number.
  const place = new Map(all.map((value) => [value, all.indexOf(value) + all.lastIndexOf(value) + 2]));
  const small = a.length <= b.length ? a : b;
  const sumOf = (values) => values.reduce((sum, value) => sum + place.get(value), 0);
  const [observed, expected, total] = [sumOf(small), small.length * (n + 1), sumOf(all)];
  // ways[k][s] = how many sets of k videos have the place sum s.
  const ways = Array.from({ length: small.length + 1 }, () => new Float64Array(total + 1));
  ways[0][0] = 1;
  for (const value of all) {
    const rank = place.get(value);
    for (let k = small.length; k >= 1; k -= 1) {
      for (let s = total - rank; s >= 0; s -= 1) ways[k][s + rank] += ways[k - 1][s];
    }
  }
  const far = Math.abs(observed - expected);
  const counted = ways[small.length];
  const sets = counted.reduce((sum, count) => sum + count, 0);
  return counted.reduce((sum, count, s) => (Math.abs(s - expected) >= far ? sum + count : sum), 0) / sets;
}

/**
 * A description only: every video of side `a` held against every video of side `b` (how many of those pairs each side had
 * the better number in), and the exact rank test. Never a chance of winning.
 */
export function describePairs(a, b, lower = false) {
  const pairs = a.flatMap((x) => b.map((y) => (x === y ? 2 : (y < x) === lower ? 1 : 0)));
  const count = (which) => pairs.filter((side) => side === which).length;
  return { total: pairs.length, first: count(0), second: count(1), ties: count(2), rankP: rankTest(a, b) };
}
