// Which published posts may stand for a number or a comparison, the same for every screen: whose audience it was, how
// many saw what a rate is a share of, and each video once. Pure: no database.
import { bottomFor, RATES } from './metrics.js';
import { parseJson } from '../core/util.js';

export const trialType = (options) => {
  const trial = parseJson(options, {})?.trial;
  return ['MANUAL', 'SS_PERFORMANCE'].includes(trial) ? trial : null;
};

/**
 * 'ordinary' | 'trial' | 'unknown'. Only Instagram has trial reels: one posted by hand or outside the app, or with options
 * that cannot be read, may have been one, so its audience is not known and it is never taken for ordinary.
 */
export function audienceOf({ platform, options, mode, tracked = false }) {
  if (platform !== 'instagram') return 'ordinary';
  if (tracked || mode === 'manual') return 'unknown';
  if (!options) return 'ordinary';
  const read = parseJson(options, null);
  if (!read || typeof read !== 'object') return 'unknown';
  if (!read.trial) return 'ordinary';
  return trialType(options) ? 'trial' : 'unknown';
}

/** A post from publishedPosts always says its audience. */
export const isOrdinary = (post) => !post.audience || post.audience === 'ordinary';

// ---- enough seen behind a rate --------------------------------------------------------------------------------------

export const MIN_EXPOSURE = 100;

// What each rate is a share of: the raw counts to try, in order. A plain count needs none.
const EXPOSURE = Object.freeze({
  skip_rate: [['reels_skip_rate', 'views']],
  avg_view_pct: [['averageViewPercentage', 'views'], ['ig_reels_avg_watch_time', 'views'], ['fb_reels_avg_watch_time', 'views'], ['fb_reels_avg_watch_time', 'plays']],
  averageViewPercentage: [['averageViewPercentage', 'views']],
  stayedToWatchPct: [['stayedToWatchPct', 'shownInFeed'], ['stayedToWatchPct', 'views']],
  ...Object.fromEntries(Object.entries(RATES).map(([metric, pair]) => [metric, [pair]])),
});

/** Every [top, bottom] that must have been read close together (collect.js pickSnapshot). */
export const PAIRS = Object.freeze([...new Map(Object.values(EXPOSURE).flat().map((pair) => [pair.join('/'), pair])).values()]);

/** How many the rate was taken from: the count read close enough to it, or null when there is none. */
export function exposureOf(post, metric) {
  for (const [top, bottom] of EXPOSURE[metric] ?? []) {
    if (post.raw?.[top] === undefined) continue;
    const value = bottomFor(post.raw, post.bottoms ?? {}, top, bottom);
    if (Number.isFinite(value)) return value;
  }
  return null;
}

export const seenEnough = (post, metric) => !Object.hasOwn(EXPOSURE, metric) || exposureOf(post, metric) >= MIN_EXPOSURE;

// ---- one video once -------------------------------------------------------------------------------------------------

export const videoOf = (post) => post.contentId ?? post.id ?? post;

export const newestFirst = (a, b) => String(b.publishedAt).localeCompare(String(a.publishedAt)) || String(b.id).localeCompare(String(a.id));

/** One post per video and platform, the newest published first. Give it only the posts that may stand. */
export function oncePerVideo(posts) {
  const seen = new Map();
  return posts.toSorted(newestFirst).filter((post) => {
    const videos = seen.get(post.platform) ?? new Set();
    seen.set(post.platform, videos);
    if (videos.has(videoOf(post))) return false;
    videos.add(videoOf(post));
    return true;
  });
}

const valueOfPost = (post, metric) => post.calc?.[metric] ?? post.raw?.[metric];

/** The posts whose number may be put in a group: ordinary, not a sample, the number read, enough seen; each video once. */
export function comparable(posts, metric, valueOf = (post) => valueOfPost(post, metric)) {
  return oncePerVideo(posts.filter((post) => !post.sample && isOrdinary(post) && Number.isFinite(valueOf(post)) && seenEnough(post, metric)));
}

/** Why none of a video's posts may stand: the nearest it came. */
function whyNot(posts, valueOf) {
  const ordinary = posts.filter(isOrdinary);
  if (ordinary.some((post) => Number.isFinite(valueOf(post)))) return 'exposure';
  if (ordinary.length) return 'noNumber';
  return posts.some((post) => post.audience === 'trial') ? 'trial' : 'unknown';
}

/**
 * The videos of each side of a comparison on ONE platform: `arms` [{ variant, posts }] and `excluded`, counted in videos.
 * A video on both sides is taken out of both; of one side, its newest version that may stand is counted (`versions` = how
 * many more there were).
 */
export function pickSides(posts, { variants, sideOf, metric, valueOf = (post) => valueOfPost(post, metric) }) {
  const excluded = { bothSides: 0, trial: 0, unknown: 0, noNumber: 0, exposure: 0, versions: 0 };
  const chosen = [];
  for (const mine of Map.groupBy(posts.filter((post) => !post.sample && variants.includes(sideOf(post))), videoOf).values()) {
    if (new Set(mine.map(sideOf)).size > 1) {
      excluded.bothSides += 1;
      continue;
    }
    const usable = mine.filter((post) => isOrdinary(post) && Number.isFinite(valueOf(post)) && seenEnough(post, metric)).toSorted(newestFirst);
    if (!usable.length) excluded[whyNot(mine, valueOf)] += 1;
    else {
      chosen.push(usable[0]);
      excluded.versions += usable.length - 1;
    }
  }
  return { arms: variants.map((variant) => ({ variant, posts: chosen.filter((post) => sideOf(post) === variant) })), excluded };
}

const videosWord = (n) => (n === 1 ? '1 video is' : `${n} videos are`);
const WHY = Object.freeze({
  bothSides: 'on both sides and counted on neither',
  trial: 'not counted: Trial Reel',
  unknown: 'not counted: it is not known who was shown it (posted by hand or outside the app)',
  exposure: `not counted: under ${MIN_EXPOSURE} views behind the number at about the time it was read`,
});

/** What was left out of a comparison, in short sentences (the missing numbers are said by each screen in its own words). */
export const excludedLines = (excluded) => Object.entries(WHY).filter(([reason]) => excluded?.[reason] > 0).map(([reason, why]) => `${videosWord(excluded[reason])} ${why}.`);
