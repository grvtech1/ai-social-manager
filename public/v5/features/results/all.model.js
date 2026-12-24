// Results: the list of all videos and the comparison of two of them. Pure.
import { PLATFORMS } from '../../../v2/features/stats/best-of.js';
import { asVideos, views } from './results.model.js';

export const PAGE = 20;
const PICKS = 2;
const read = (key, scale = 1) => post => Number.isFinite(post.raw?.[key]) ? post.raw[key] / scale : null;
const metric = (key, unit, value = read(key), lower = false) => Object.freeze({ key, unit, value, lower });

// Numbers from about 72 hours after posting (the app accepts 47 to 97). `latest` is the count so far: the older
// video had longer to collect it, so it names nobody as ahead.
const LATEST = Object.freeze({ key: 'latest', unit: 'count', value: post => views(post, true), noLead: true });
const METRICS = Object.freeze({
  youtube: [metric('views', 'count', post => views(post)), metric('stayedToWatchPct', 'percent'),
    metric('averageViewPercentage', 'percent'), metric('shares', 'count'), LATEST],
  instagram: [metric('views', 'count', post => views(post)), metric('reels_skip_rate', 'percent', undefined, true),
    metric('ig_reels_avg_watch_time', 'seconds', read('ig_reels_avg_watch_time', 1000)), metric('saved', 'count'), metric('shares', 'count'), LATEST],
  facebook: [metric('views', 'count', post => views(post)),
    metric('fb_reels_avg_watch_time', 'seconds', read('fb_reels_avg_watch_time', 1000)), metric('shares', 'count'), LATEST],
});

/** Newest first; each video once, with the views so far on each platform it is on. */
export function allVideos(posts) {
  const own = posts.filter(p => p.contentId && !p.sample && PLATFORMS.includes(p.platform));
  return asVideos(own).toSorted((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt));
}

export function togglePick(picked, id) {
  if (picked.includes(id)) return picked.filter(x => x !== id);
  return picked.length < PICKS ? [...picked, id] : picked;
}
export const picksFull = picked => picked.length === PICKS;

const newestPost = (posts, contentId, platform) => posts.filter(p => p.contentId === contentId && p.platform === platform && !p.sample)
  .toSorted((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt))[0];

function compareRow({ key, unit, value, lower, noLead }, postA, postB, trial) {
  const a = value(postA);
  const b = value(postB);
  const even = trial || noLead || a === null || b === null || a === b;
  return { key, unit, a, b, ahead: even ? null : (a > b) !== lower ? 'a' : 'b' };
}

/**
 * { titles, platforms: [{ platform, trials: [a, b], rows: [{ key, unit, a, b, ahead }] }] }: only the platforms both videos are on. A trial reel
 * is shown to other people than a normal reel, so with one in the pair nobody is ahead there.
 */
export function compareTwo(posts, [idA, idB]) {
  const platforms = PLATFORMS.map(platform => ({ platform, a: newestPost(posts, idA, platform), b: newestPost(posts, idB, platform) }))
    .filter(p => p.a && p.b)
    .map(({ platform, a, b }) => ({ platform, trials: [Boolean(a.trial), Boolean(b.trial)],
      rows: METRICS[platform].map(m => compareRow(m, a, b, Boolean(a.trial || b.trial)))
      .filter(row => row.key === 'views' || row.a !== null || row.b !== null) }));
  return { titles: [idA, idB].map(id => posts.find(p => p.contentId === id)?.title ?? ''), platforms };
}
