import { exposureIn, WATCH_SHARES } from '../../core/claim.js';
import { ageDays, isHinglish, PLATFORMS, WEEK_DAYS } from '../../../v2/features/stats/best-of.js';

export const MIN_VIEWS = 100;
export const MIN_SAMPLE = 3;
const count = value => Number.isFinite(value) && value >= 0 ? value : null;
/** Shown to the usual audience: not a trial reel, and not one whose audience nobody knows (server: evidence.js). */
export const ordinary = post => !post.trial && post.audience !== 'unknown';

/** Whether enough saw what a watch share is taken from: the count read close to it, or else the post's own views. */
export function shareSeen(post, metric) {
  const read = exposureIn(post, WATCH_SHARES[metric]);
  return (read === undefined ? views(post) : read) >= MIN_VIEWS;
}

// Only rankings can use a reading outside the snapshot window. A recorded zero wins over plays.
export function views(post, latest = false) {
  const snapshot = count(post.raw?.views) ?? (post.platform === 'facebook' ? count(post.raw?.plays) : null);
  return latest ? count(post.latest?.value) ?? snapshot : snapshot;
}

export function postsInWindow(posts, now, days) {
  if (!Number.isFinite(days) || days <= 0) throw new RangeError('Expected a positive number of days');
  const seen = new Set();
  return posts.filter(p => {
    if (!p?.contentId || p.sample || !PLATFORMS.includes(p.platform)) return false;
    const age = ageDays(p, now);
    return age >= 0 && age <= days;
  }).sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt)).filter(p => {
    const key = p.platform + ':' + p.contentId;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

const distinct = posts => new Set(posts.map(p => p.contentId)).size;

export function postsPerWeek(posts, now, weeks = 4) {
  if (!Number.isFinite(weeks) || weeks <= 0) throw new RangeError('Expected a positive number of weeks');
  return Math.round(distinct(postsInWindow(posts, now, weeks * WEEK_DAYS)) / weeks);
}

// why-views uses the first publication across platforms, with the last post on each platform.
// Only the comparison uses this adapter. Results keeps the platform's own date.
export function asVideos(posts) {
  const videos = new Map();
  for (const p of posts.toSorted((a, b) => Date.parse(a.publishedAt) - Date.parse(b.publishedAt))) {
    const { contentId, title, publishedAt, platform } = p;
    const video = videos.get(contentId) ?? { contentId, title, publishedAt, platforms: {} };
    const entry = { postId: p.id, views: views(p, true), at: p.latest?.at ?? null };
    videos.set(contentId, { ...video, platforms: { ...video.platforms, [platform]: entry } });
  }
  return [...videos.values()];
}

export function weekOf(posts, now, platform) {
  const rows = postsInWindow(posts, now, WEEK_DAYS).filter(p => p.platform === platform);
  // Newest first. Stable sort preserves the exact timestamp tie-break before rounding days.
  const ranked = rows.map(p => ({ post: p, views: views(p, true) })).filter(r => r.views !== null)
    .sort((a, b) => b.views - a.views)
    .map(({ post, views }) => ({
      id: post.contentId, title: post.title, platform, views, days: Math.floor(ageDays(post, now)),
      lang: isHinglish(post.title) ? 'hi-Latn' : '', verdict: '',
    }));
  const n = ranked.length;
  const reason = !n ? 'no_number' : n < 4 ? 'not_enough_videos'
    : ranked[0].views === ranked.at(-1).views ? 'not_enough_difference' : null;
  const best = reason ? [] : ranked.slice(0, 3);
  const candidates = ranked.slice(3).filter(r => r.days >= 2);
  const worstReason = reason ?? (candidates.length < 3 ? 'not_enough_videos' : null);
  const worst = worstReason ? [] : candidates.slice(-3).reverse();
  return { platform, n, best, worst, reason, worstReason };
}

function viewNumbers(rows) {
  const values = rows.map(p => views(p)).filter(Number.isFinite);
  const n = values.length;
  if (n < MIN_SAMPLE) return { n, values, median: null, reason: n ? 'not_enough_videos' : 'no_number' };
  const sorted = values.toSorted((a, b) => a - b);
  const mid = Math.floor(n / 2);
  const median = n % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  return { n, median, reason: median === 0 ? 'almost_no_views' : null };
}

function mean(rows, key, scale = 1) {
  const values = rows.map(p => count(p.raw?.[key])).filter(Number.isFinite);
  const n = values.length;
  const value = n ? values.reduce((a, b) => a + b, 0) / n / scale : null;
  return { n, value, reason: n ? null : 'no_number' };
}

function followersPer1000(rows) {
  const observed = rows.map(p => ({
    views: views(p), followers: p.platform === 'youtube' ? p.calc?.net_subscribers : p.raw?.follows,
  })).filter(p => p.views !== null);
  const above = observed.filter(p => p.views >= MIN_VIEWS);
  const eligible = above.filter(p => count(p.followers) !== null);
  const n = eligible.length;
  if (n < MIN_SAMPLE) {
    const low = observed.length > above.length && above.length < MIN_SAMPLE;
    const missing = !above.some(p => Number.isFinite(p.followers));
    return { n, value: null, reason: low ? 'too_few_views' : missing ? 'no_number' : 'not_enough_videos' };
  }
  const sum = key => eligible.reduce((total, p) => total + p[key], 0);
  return { n, value: sum('followers') / sum('views') * 1000, reason: null };
}

function byPlatform(select) {
  return Object.fromEntries(PLATFORMS.map(platform => [platform, select(platform)]));
}

export function outcomeRow(posts, now, days = 28) {
  const recent = postsInWindow(posts, now, days);
  const platforms = byPlatform(platform => {
    const rows = recent.filter(p => p.platform === platform);
    // Every post counts as posted; only ordinary ones are averaged (a trial reel or an unknown audience is another audience).
    const own = rows.filter(ordinary);
    const numbers = { n: rows.length, views: viewNumbers(own), followersPer1000: followersPer1000(own) };
    return platform === 'instagram' ? {
      ...numbers, skipRate: mean(own, 'reels_skip_rate'), watchSeconds: mean(own, 'ig_reels_avg_watch_time', 1000),
    } : numbers;
  });
  return { days, n: distinct(recent), platforms };
}
