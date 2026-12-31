// Results, the videos in groups: by length, series, topic and opening, for the platform and number of the drawing. Pure.
// A video counts once. A group under 5 videos has no usual value: it says it is too small. A group is called the best only
// when core/claim.js may say it (8 videos in it and in the next one). Nothing here says what to do.
import { median } from '../../../v2/features/stats/charts.js';
import { claim, CLAIM_PER_SIDE } from '../../core/claim.js';
import { measured, METRICS, metricsFor, MIN_CLEAR } from './draw.model.js';
import { ordinary } from './results.model.js';

const LENGTHS = Object.freeze(['<30s', '30–45s', '45s+']);
export const DIMENSIONS = Object.freeze({
  length: post => (LENGTHS.includes(post.durationBucket) ? post.durationBucket : null),
  series: post => post.series || null,
  topic: post => post.topic || null,
  opening: post => post.opening || null,
});

const rank = (value, lower) => (lower ? -value : value);

function groupsFor(rows, keyOf, lower, byLength) {
  const members = new Map();
  for (const row of rows) {
    const key = keyOf(row.post);
    members.set(key, [...(members.get(key) ?? []), row]);
  }
  const groups = [...members].map(([key, list]) => ({
    key, n: list.length,
    usual: list.length >= MIN_CLEAR ? median(list.map(r => r.value)) : null,
    videos: list.toSorted((a, b) => (lower ? a.value - b.value : b.value - a.value)).map(({ post: _post, ...r }) => r),
  }));
  // The group of videos with nothing known is last. Lengths stay in their own order; the others put the big enough groups first.
  return groups.toSorted((a, b) => (a.key === null) - (b.key === null)
    || (byLength ? LENGTHS.indexOf(a.key) - LENGTHS.indexOf(b.key)
      : (b.usual !== null) - (a.usual !== null)
        || (a.usual === null ? b.n - a.n : rank(b.usual, lower) - rank(a.usual, lower))));
}

/** The key of the group that did better than the others, only when that may be said; else null. */
function bestOf(groups, lower) {
  const [first, ...rest] = groups.filter(g => g.key !== null && g.usual !== null).toSorted((a, b) => rank(b.usual, lower) - rank(a.usual, lower));
  const next = rest.find(g => g.n >= CLAIM_PER_SIDE);
  if (!next) return null;
  const [mine, other] = [first, next].map(g => g.videos.map(v => v.value));
  return claim(other, mine, { lower }).leader === 1 ? first.key : null;
}

/** { platform, metric, n, dimensions: [{ id, best, groups: [{ key, n, usual, width, videos }] }] } */
export function groupsModel(posts, platform, metric) {
  const safe = metricsFor(platform).includes(metric) ? metric : 'views';
  const { lower, percent } = METRICS[safe];
  // Groups are held against each other, so a post whose audience is not known is in none (trial reels already are out).
  const { rows } = measured(posts.filter(ordinary), platform, safe);
  const dimensions = Object.entries(DIMENSIONS).map(([id, keyOf]) => {
    const groups = groupsFor(rows, keyOf, lower, id === 'length');
    const top = Math.max(percent ? 100 : 1, ...groups.map(g => g.usual ?? 0));
    return { id, best: bestOf(groups, lower), groups: groups.map(g => ({ ...g, width: g.usual === null ? 0 : Math.round(g.usual / top * 1000) / 10 })) };
  });
  return { platform, metric: safe, n: rows.length, dimensions };
}

/** The names he gave his series, by id and by name: a video can carry either one. */
export function seriesNames(list) {
  if (!Array.isArray(list)) return {};
  return Object.fromEntries(list.filter(s => s && typeof s.name === 'string' && s.name)
    .flatMap(s => [[s.id, s.name], [s.name, s.name]]));
}
