// Phase 10 E3: hook results. For the published posts, the numbers of each hook choice (the hook the owner picked, the hook
// the app picked, or no hook note) side by side, inside one group: platform, how long after posting, normal or trial reel,
// topic type and length band. Nothing here compares, ranks or explains: it only sits the numbers next to each other.
// Readings follow the one rule of every screen (snapshots.js readingsAt, through buildCheckIns), so E3 and Compare show the
// same number. A video counts once per platform, check-in and audience, and a post whose audience is not known is in no
// group. Two reads for the whole list (readings, refusals) and one statement for the counts (posts made outside the app,
// image posts): the statements do not grow with the posts.
import { newestFirst, videoOf } from './evidence.js';
import { METRIC_DEFINITIONS } from './metrics.js';
import { buildCheckIns, rowsAt, windowFor } from './post-comparison.js';
import { bottomOf } from './snapshots.js';
import { topicTypeOf } from '../learning/topic-type.js';

const NUMBERS = ['views', 'reach', 'saved', 'shares', 'follows'];
// Facebook's plays stand in for its views when a window has no views reading (a views reading of 0 still wins).
const READ = new Set([...NUMBERS, 'plays']);
const PLATFORM_ORDER = ['youtube', 'instagram', 'facebook'];
const ARMS = ['owner', 'app', 'none'];
const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
/** Platform, then age, then normal before trial, then the biggest group first (a steady order for the screen). */
const byDisplayOrder = (a, b) => compare(PLATFORM_ORDER.indexOf(a.platform), PLATFORM_ORDER.indexOf(b.platform)) || compare(a.windowHours, b.windowHours)
  || compare(a.trial ?? '', b.trial ?? '') || compare(b.posts, a.posts) || compare(a.topic ?? '', b.topic ?? '') || compare(a.band, b.band);

/** The shown metrics each platform defines (metrics.js): a metric a platform never gives has no cell at all. */
const SHOWN = Object.fromEntries(PLATFORM_ORDER.map(platform => [platform,
  NUMBERS.filter(metric => METRIC_DEFINITIONS.some(([p, m]) => p === platform && m === metric))]));
const gives = (platform, metric) => SHOWN[platform]?.includes(metric) ?? false;
const sum = values => values.reduce((total, value) => total + value, 0);

/** The middle value; with an even count the mean of the two middle ones, rounded to a whole number. */
function middle(values) {
  const sorted = values.toSorted((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

const MS_PER_HOUR = 3_600_000;
/** Only Facebook reach has a refusal sentence ("not given for Reels"). Every other refusal is just "no number". */
const refusable = (platform, metric) => platform === 'facebook' && metric === 'reach';

const armOf = post => (['owner', 'app'].includes(post.hookChoice?.chosenBy) ? post.hookChoice.chosenBy : 'none');

/** One metric of one row: how many posts, how many have a reading, the middle value, why not, the ages read at. */
function cellOf(platform, items, metric, refused) {
  const reads = items.map(item => item.versions.find(version => version.reading[metric])?.reading[metric]).filter(Boolean);
  const base = { n: items.length, nRead: reads.length };
  if (!reads.length) {
    const unavailable = refusable(platform, metric) && items.some(item => item.versions.some(version => refused.has(`${version.post.id}|${metric}`)));
    return { ...base, value: null, reason: unavailable ? 'unavailable' : 'no_number', ages: [] };
  }
  return { ...base, value: middle(reads.map(read => read.value)), reason: null, ages: reads.map(read => read.ageHours).toSorted((a, b) => a - b) };
}

/** Saves for every 1,000 people reached: sum of saves over sum of reach of the posts that have both, read at about the same time; never a median of rates. */
function rateCell(items) {
  const both = items.map(item => item.versions.find(version => version.reading.saved && version.reading.reach)).filter(Boolean);
  const together = both.map(item => ({ saved: item.reading.saved.value, reach: bottomOf(item.reading.saved.ageHours, item.reading.reach, item.reachRows, item.hours) })).filter(pair => pair.reach !== null);
  const usable = together.filter(pair => pair.reach > 0);
  const base = { n: items.length, nRead: usable.length, ages: [] };
  if (!both.length) return { ...base, value: null, reason: 'no_number' };
  if (!together.length) return { ...base, value: null, reason: 'apart' };
  if (!usable.length) return { ...base, value: null, reason: 'zero_reach' };
  return { ...base, value: (sum(usable.map(pair => pair.saved)) / sum(usable.map(pair => pair.reach))) * 1000, reason: null };
}

function rowOf(platform, arm, items, refused) {
  const cells = Object.fromEntries((SHOWN[platform] ?? []).map(metric => [metric, cellOf(platform, items, metric, refused)]));
  if (gives(platform, 'saved') && gives(platform, 'reach')) cells.savedPer1000 = rateCell(items);
  const flagged = items.some(item => item.post.hookChoice?.flag === 'payoff_deleted');
  return { arm, flag: flagged ? 'payoff_deleted' : null, posts: items.length, cells };
}

/** The reading of each shown metric of one post in one window (a check-in's `metrics`). */
function readingsOf(platform, metrics) {
  const reading = {};
  for (const metric of SHOWN[platform] ?? []) {
    const got = metric === 'views' && platform === 'facebook' ? (metrics.views ?? metrics.plays) : metrics[metric];
    if (got) reading[metric] = got;
  }
  return reading;
}

const audienceKey = post => JSON.stringify([post.platform, post.trial ?? null, videoOf(post)]);

/** The videos whose published versions carry two different hook notes: each is on both sides, so it is in neither row. */
function onBothArms(posts) {
  const byVideo = Map.groupBy(posts, audienceKey);
  return new Set([...byVideo].filter(([, versions]) => new Set(versions.map(armOf)).size > 1).map(([key]) => key));
}

/**
 * One entry per video, platform, check-in and audience: its newest version with a reading speaks for it, and an older one
 * of the same group only for a number the newest lacks.
 */
function onceEach(entries) {
  const byVideo = Map.groupBy(entries, e => JSON.stringify([audienceKey(e.post), e.hours]));
  return [...byVideo.values()].map(list => {
    const [newest, ...older] = list.toSorted((a, b) => newestFirst(a.post, b.post));
    const same = older.filter(e => e.topic === newest.topic && e.post.durationBucket === newest.post.durationBucket);
    return { ...newest, versions: [newest, ...same] };
  });
}

/**
 * `{ groups, leftOut, imagePosts, unknownAudience, bothArms }` for the published `posts` (publishedPosts, with hookChoice and trial). A post is in a
 * window (24, 72, 168 h) only when it is old enough for it (windowFor's lower edge) AND has a reading there, so every count
 * below (group, row, cell) is a count of read posts. A video of no known topic type is in no group (as in Results' byTopic).
 * `leftOut` counts tracked posts: made outside the app, so they have no package and no hook record. `imagePosts` counts
 * published image posts: they have no outcome numbers, so the screen only says so. `unknownAudience` and `bothArms` count
 * videos left out because nobody knows who was shown them, or because they are on both sides.
 */
export function buildOutcomes(db, posts, now = Date.now()) {
  // One statement for both counts, so the statement count stays constant in the number of posts.
  const { n: leftOut, images: imagePosts } = db.get("SELECT (SELECT COUNT(*) FROM tracked_links l WHERE NOT EXISTS (SELECT 1 FROM posts p WHERE p.platform = l.platform AND p.remote_id = l.remote_id AND p.state = 'published')) AS n, (SELECT COUNT(*) FROM image_posts WHERE state = 'published') AS images");
  const topical = posts.filter(post => !post.sample && topicTypeOf(post));
  const real = topical.filter(post => post.audience !== 'unknown');
  const unknownAudience = new Set(topical.filter(post => post.audience === 'unknown').map(audienceKey)).size;
  const mixed = onBothArms(real);
  const counted = { leftOut, imagePosts, unknownAudience, bothArms: mixed.size };
  if (!real.length) return { groups: [], ...counted };
  const ids = real.map(post => post.id);
  const marks = ids.map(() => '?').join(',');
  const rows = db.all(
    `SELECT id, post_id, metric, value, post_age_hours, snapshot_label, source, collected_at FROM metric_observations
     WHERE post_id IN (${marks}) AND metric IN (${[...READ].map(() => '?').join(',')})`,
    ...ids, ...READ
  );
  const refused = new Set(db.all(`SELECT post_id, metric FROM metric_unavailable WHERE post_id IN (${marks})`, ...ids).map(r => `${r.post_id}|${r.metric}`));
  const byPost = Map.groupBy(rows, row => row.post_id);
  const entries = real.filter(post => !mixed.has(audienceKey(post))).flatMap(post => {
    const topic = topicTypeOf(post);
    const age = (now - Date.parse(post.publishedAt)) / MS_PER_HOUR;
    return buildCheckIns(byPost.get(post.id) ?? [], READ)
      .filter(({ hours }) => age >= windowFor(hours)[0])
      .map(({ hours, metrics }) => ({ post, hours, topic, trial: post.trial ?? null, reading: readingsOf(post.platform, metrics),
        reachRows: rowsAt((byPost.get(post.id) ?? []).filter(row => row.metric === 'reach'), hours) }))
      .filter(entry => Object.keys(entry.reading).length > 0);
  });
  const groups = [...Map.groupBy(onceEach(entries), e => JSON.stringify([e.post.platform, e.hours, e.trial, e.topic, e.post.durationBucket])).values()]
    .map(items => ({
      platform: items[0].post.platform, windowHours: items[0].hours, trial: items[0].trial, topic: items[0].topic, band: items[0].post.durationBucket,
      posts: items.length,
      rows: ARMS.map(arm => [arm, items.filter(item => armOf(item.post) === arm)]).filter(([, found]) => found.length)
        .map(([arm, found]) => rowOf(items[0].post.platform, arm, found, refused)),
    }));
  return { groups: groups.toSorted(byDisplayOrder), ...counted };
}
