// What may be said about the two sides of a comparison, in words. The rule is public/v5/core/claim.js. Pure.
import { CLAIM_PER_SIDE, claim, describePairs } from '../../public/v5/core/claim.js';

const MIN_MEDIAN_VIEWS = 5; // under this typical number on both sides nobody sees the platform
const VIEW_COUNTS = new Set(['views', 'reach']);
const PERCENT = new Set(['skip_rate', 'avg_view_pct', 'averageViewPercentage', 'stayedToWatchPct']);
const PER_1000 = new Set(['shares_per_1k_views', 'subs_per_1k_engaged', 'shares_per_1k_reach', 'saved_per_1k_reach', 'follows_per_1k_reach']);
const WORDS = Object.freeze({
  skip_rate: 'skips in the first 3 s (lower is better)', views: 'views', reach: 'reach', avg_view_pct: 'share of the video watched', averageViewPercentage: 'share of the video watched',
  stayedToWatchPct: 'stayed to watch', engaged_view_rate: 'engaged views', shares_per_1k_views: 'shares per 1,000 views', subs_per_1k_engaged: 'new subscribers per 1,000 engaged views',
  shares_per_1k_reach: 'shares per 1,000 people reached', saved_per_1k_reach: 'saves per 1,000 people reached', follows_per_1k_reach: 'follows per 1,000 people reached',
  shares: 'shares', saved: 'saves', follows: 'follows', subscribersGained: 'new subscribers',
});

export const lowerIsBetter = (metric) => metric === 'skip_rate';

const decimalsOf = (metric) => (PER_1000.has(metric) ? 1 : metric === 'engaged_view_rate' ? 2 : 0);

/** A number as the screens show it. */
export function shownNumber(metric, value) {
  if (!Number.isFinite(value)) return '—';
  if (PERCENT.has(metric)) return `${Math.round(value)}%`;
  if (metric === 'engaged_view_rate') return `${Math.round(value * 100)}%`;
  return PER_1000.has(metric) ? value.toFixed(1) : Math.round(value).toLocaleString('en-IN');
}

// Of three or more sides, the answer would depend on which two were written first.
export const manySides = (n) => ({ label: 'many_sides', text: `This test has ${n} sides. The app compares two at a time, so it names no leader. Look at the number of each side, or start a new test with two of them.` });

const nothing = (verdict) => ({ verdict, interval: null, pBetter: null, description: null });

function early(arms, need, nameOf) {
  const counted = arms.map((a) => `${nameOf(a.variant)}: ${a.n}`).join(', ');
  return nothing({ label: 'insufficient', reason: 'few', text: `Too early to tell: ${need} different videos are needed on each side (${counted}).` });
}

/**
 * The verdict on `arms` [{ variant, n, median, values }] of one platform, one number per video:
 * { verdict: { label, reason, text }, interval, pBetter (a diagnostic for the second side), description }.
 */
export function judge(arms, metric, { need, nameOf }) {
  if (arms.length > 2) return nothing(manySides(arms.length));
  const needed = Math.max(need, CLAIM_PER_SIDE);
  if (arms.length < 2 || arms.some((a) => a.n < needed)) return early(arms, needed, nameOf);
  const [a, b] = arms;
  const lower = lowerIsBetter(metric);
  const result = claim(a.values, b.values, { lower, decimals: decimalsOf(metric), floor: VIEW_COUNTS.has(metric) ? MIN_MEDIAN_VIEWS : null });
  if (result.reason === 'unseen') return nothing({ label: 'insufficient', reason: 'unseen', text: `Too early to tell: almost no views on either side yet (typical ${metric} under ${MIN_MEDIAN_VIEWS}).` });
  const words = WORDS[metric] ?? metric;
  const shown = arms.map((arm) => shownNumber(metric, arm.median));
  const rest = {
    interval: result.interval,
    pBetter: result.support, // the share of draws the second side was ahead in; written the other way round, 1 minus it
    description: describePairs(a.values, b.values, lower),
  };
  if (result.reason) {
    const why = result.reason === 'rounds' ? `the typical videos look the same on ${words}` : `the two sides are not clearly apart on ${words} yet`;
    return { ...rest, verdict: { label: 'no_clear_difference', reason: result.reason, text: `Too early to tell: ${why} (typical video ${shown[0]} and ${shown[1]}, ${a.n} and ${b.n} videos).` } };
  }
  const [win, lose] = [result.leader, 1 - result.leader];
  const text = `"${nameOf(arms[win].variant)}" did better on ${words}: typical video ${shown[win]} against ${shown[lose]} (${arms[win].n} and ${arms[lose].n} videos). An early answer: it can change as you post more.`;
  return { ...rest, verdict: { label: 'directional', reason: null, text } };
}
