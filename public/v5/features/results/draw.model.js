// Results as a drawing: one platform and one number at a time. Pure.
// The numbers are those of about 72 hours after posting, so an old video and a new one are judged alike. A video counts once,
// by its newest version that has the number. Samples and trial reels are never counted. Platforms are never put together.
import { PLATFORMS } from '../../../v2/features/stats/best-of.js';
import { median } from '../../../v2/features/stats/charts.js';
import { MIN_VIEWS, views, shareSeen } from './results.model.js';

export const MIN_USUAL = 3; // under this there is no usual value
export const MIN_CLEAR = 5; // under this a group says little, and no video is marked
export const FOLD_OVER = 12;
const HEAD = 8;
// One video over 4 times the next would turn every other bar into a sliver: its bar is cut and the rest get their own scale.
const CUT = Object.freeze({ over: 4, next: 0.8 });
const TAIL = 4;
// How far from the usual, and from the next one, a video has to be before it is marked.
const FAR = Object.freeze({ views: 20, times: 1.5, ahead: 1.25, points: 10, lead: 5 });

// A share of a handful of views says nothing.
const share = key => post => {
  const value = post.calc?.[key];
  return Number.isFinite(value) && value >= 0 && shareSeen(post, key) ? value : null;
};
const has = key => post => Number.isFinite(post.calc?.[key]);

export const METRICS = Object.freeze({
  views: Object.freeze({ value: post => views(post), lower: false, percent: false, only: null, floor: 5 }), // a typical video under 5 views: nobody sees the platform
  watched: Object.freeze({ value: share('avg_view_pct'), read: has('avg_view_pct'), lower: false, percent: true, only: null }),
  skipped: Object.freeze({ value: share('skip_rate'), read: has('skip_rate'), lower: true, percent: true, only: 'instagram' }),
});

export const metricsFor = platform => Object.keys(METRICS).filter(key => !METRICS[key].only || METRICS[key].only === platform);

const counts = (post, platform) => post.platform === platform && post.contentId && !post.sample && !post.trial;
const newestFirst = (a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt);

/**
 * { rows: [{ id, title, publishedAt, value, post }] newest first, low, unread }.
 * low = videos left out because they have under 100 views; unread = videos with no number yet.
 */
export function measured(posts, platform, metric) {
  const { value, read } = METRICS[metric];
  const own = posts.filter(p => counts(p, platform)).toSorted(newestFirst);
  const drawn = new Map();
  for (const post of own) {
    const n = drawn.has(post.contentId) ? null : value(post);
    if (n !== null) drawn.set(post.contentId, { id: post.contentId, title: post.title ?? '', publishedAt: post.publishedAt, value: n, post });
  }
  const left = new Set(own.filter(p => !drawn.has(p.contentId)).map(p => p.contentId));
  // Under 100 views with a reading of the share: the reading is there, the views are too few.
  const low = new Set(read ? own.filter(p => left.has(p.contentId) && read(p) && views(p) !== null && views(p) < MIN_VIEWS)
    .map(p => p.contentId) : []);
  return { rows: [...drawn.values()], low: low.size, unread: left.size - low.size };
}

function standsOut(rows, usual, metric) {
  if (rows.length < MIN_CLEAR) return null;
  const [a, b] = rows.map(r => r.value);
  if (metric === 'views') return a - usual >= FAR.views && a >= usual * FAR.times && a >= b * FAR.ahead ? rows[0].id : null;
  const sign = METRICS[metric].lower ? -1 : 1;
  return sign * (a - usual) >= FAR.points && sign * (a - b) >= FAR.lead ? rows[0].id : null;
}

const percentOf = (value, top) => Math.round(value / top * 1000) / 10;

/** The bars of one platform for one number, best first. A share is drawn on the full scale of 100. */
export function drawModel(posts, platform, metric) {
  const safe = metricsFor(platform).includes(metric) ? metric : 'views';
  const { percent, lower } = METRICS[safe];
  const { rows, low, unread } = measured(posts, platform, safe);
  const best = rows.toSorted((a, b) => (lower ? a.value - b.value : b.value - a.value)); // stable: a tie keeps the newest first
  const cut = safe === 'views' && best[1]?.value > 0 && best[0].value > CUT.over * best[1].value;
  const top = cut ? best[1].value / CUT.next : Math.max(percent ? 100 : 1, ...best.map(r => r.value));
  const usual = best.length >= MIN_USUAL ? median(best.map(r => r.value)) : null;
  const marked = usual === null ? null : standsOut(best, usual, safe);
  return {
    platform, metric: safe, n: best.length, low, unread, usual, usualAt: usual === null ? null : percentOf(usual, top),
    marked, cut: cut ? best[0].value : null,
    rows: best.map(({ post: _post, ...r }) => ({ ...r, width: Math.min(100, percentOf(r.value, top)), mark: r.id === marked })),
  };
}

/** The rows on show: the best and the weakest, with the middle folded away on a long list. */
export function folded(rows, open) {
  if (open || rows.length <= FOLD_OVER) return { head: rows, hidden: 0, tail: [] };
  return { head: rows.slice(0, HEAD), hidden: rows.length - HEAD - TAIL, tail: rows.slice(-TAIL) };
}

/** Where the drawing starts: the platform with the most videos to draw, on views. */
export function defaultPick(posts) {
  const totals = PLATFORMS.map(platform => measured(posts, platform, 'views').rows.length);
  return { platform: PLATFORMS[totals.indexOf(Math.max(...totals))], metric: 'views' };
}

/** The next choice after a press. A number the new platform does not give becomes views. */
export function nextPick(pick, change) {
  const next = { ...pick, ...change };
  if (!PLATFORMS.includes(next.platform)) return pick;
  return { platform: next.platform, metric: metricsFor(next.platform).includes(next.metric) ? next.metric : 'views' };
}

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

/** When the numbers of each platform came last: [{ platform, posts, age }] (age in ms, null = none yet), or null when unreadable. */
export function freshness(byPlatform, now) {
  if (!isObject(byPlatform)) return null;
  const rows = PLATFORMS.map(platform => {
    const part = byPlatform[platform];
    if (!isObject(part) || !Number.isFinite(part.posts)) return null;
    const at = Date.parse(part.lastCollectedAt);
    return { platform, posts: part.posts, age: Number.isFinite(at) ? Math.max(0, now - at) : null };
  });
  return rows.includes(null) ? null : rows;
}
