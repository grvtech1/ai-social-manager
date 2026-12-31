// "Views kam kyun?" (20 Oct, his ask: "meri videos par bahut kam views aa rahe hain, kyu?"): every video the app
// published, read the way the platforms read a Short or a Reel — did people leave in the first seconds (Instagram's
// 3-second skip rate, YouTube's "stayed to watch"), how much of it they watched, and whether it went past the first
// group of people a platform tries a new video on — next to his own middle values, and by who spoke (his face on
// camera, his recorded voice, an AI voice), so the kinds are compared on his own numbers. Only numbers the platforms
// gave: one that is missing is left out, and a kind with fewer than WHY.minGroup videos says it is too early.
import { parseJson } from '../core/util.js';

export const WHY = Object.freeze({
  hookSkip: 60, // Instagram: this many in 100 or more swiped away within 3 s = the opening lost them
  goodSkip: 45, // ...this many or fewer = the opening held
  hookStayed: 50, // YouTube Shorts: this many in 100 or fewer stayed to watch = the opening lost them
  lowWatch: 0.25, // watched less than a quarter of the video on average = the middle lost them
  goodWatch: 0.4,
  minGroup: 3, // fewer videos of a kind than this: too early to compare kinds
});

export const SPEAKERS = Object.freeze({ face: 'Your face', voice: 'Your voice', ai: 'AI voice', avatar: 'AI avatar', unknown: 'Unknown' });

const round = (x, d = 0) => Math.round(x * 10 ** d) / 10 ** d;
const pctText = (share) => `${round(share * 100)}%`;
const median = (xs) => {
  const s = xs.filter(Number.isFinite).sort((a, b) => a - b);
  if (!s.length) return null;
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};

/** Who spoke in a video: his face on camera, an AI avatar, his recorded voice, an AI voice, or unknown (no render, or nobody speaks). */
export function speakerOf(pkg, render) {
  const mode = pkg?.presenter?.mode;
  if (mode === 'camera') return 'face';
  if (mode === 'avatar') return 'avatar';
  if (render?.tts_provider === 'camera') return 'face'; // a finished camera video brought in as a file has no presenter set
  if (!render?.tts_provider || render.tts_provider === 'none') return 'unknown';
  return render.tts_provider === 'upload' ? 'voice' : 'ai';
}

/**
 * One platform's numbers for a video, from the newest value of each metric; `share` = how much
 * of it was watched.
 *
 * YouTube also includes:
 *   trafficSplit  — { LOCATION: views, total: sum } when traffic_* metrics were collected, else null.
 *                   SHORTS_FEED, SEARCH, WATCH, BROWSE, EMBEDDED, … (insightPlaybackLocationType).
 */
export function platformStats(platform, latest, durationS) {
  const v = (m) => (Number.isFinite(latest[m]) ? latest[m] : null);
  const ofLength = (s) => (s !== null && durationS > 0 ? Math.min(1, s / durationS) : null);
  if (platform === 'instagram') {
    const avgMs = v('ig_reels_avg_watch_time');
    const avgS = avgMs === null ? null : avgMs / 1000;
    return { views: v('views'), reach: v('reach'), skip: v('reels_skip_rate'), avgS, share: ofLength(avgS), shares: v('shares'), saves: v('saved'), comments: v('comments'), follows: v('follows') };
  }
  if (platform === 'youtube') {
    const avgS = v('averageViewDuration');
    const pct = v('averageViewPercentage');
    // Traffic split by playback location (insightPlaybackLocationType).
    const TRAFFIC_PREFIX = 'traffic_';
    const locationEntries = Object.entries(latest).filter(([k]) => k.startsWith(TRAFFIC_PREFIX));
    const trafficSplit = locationEntries.length
      ? {
          ...Object.fromEntries(locationEntries.map(([k, val]) => [k.slice(TRAFFIC_PREFIX.length), val])),
          total: locationEntries.reduce((s, [, val]) => s + val, 0),
        }
      : null;
    return {
      views: v('views'),
      stayed: v('stayedToWatchPct'),
      avgS,
      share: pct !== null ? Math.min(1, pct / 100) : ofLength(avgS),
      likes: v('likes'),
      comments: v('comments'),
      subs: v('subscribersGained'),
      trafficSplit,
    };
  }
  const avgMs = v('fb_reels_avg_watch_time');
  return { views: v('views') ?? v('plays'), avgS: avgMs === null ? null : avgMs / 1000 };
}

/** What the numbers say about one video: { key, text }: the opening, the middle, how far it went, or too early. */
export function verdictOf(video, rules = WHY) {
  const ig = video.platforms.instagram ?? {};
  const yt = video.platforms.youtube ?? {};
  const skip = ig.skip ?? null;
  const stayed = yt.stayed ?? null;
  const share = ig.share ?? yt.share ?? null;
  const most = Math.max(0, ...Object.values(video.platforms).map((p) => p.views ?? 0));
  if (skip === null && stayed === null && share === null) {
    if (Number.isFinite(ig.avgS ?? yt.avgS)) return { key: 'early', text: 'The average watch time is in, but the length of the posted film is not known, so how much of it was watched cannot be said.' };
    return most
      ? { key: 'early', text: 'Only views are available. Check the platform’s opening and watch-time metrics before judging the script.' }
      : { key: 'none', text: 'Numbers not in yet.' };
  }
  const skipTriggered = skip !== null && skip >= rules.hookSkip;
  const stayedTriggered = stayed !== null && stayed <= rules.hookStayed;
  if (skipTriggered || stayedTriggered) {
    let what;
    if (skipTriggered && stayedTriggered) {
      what = `${round(skip)}% swiped in the first 3 s on Instagram and ${round(stayed)}% stayed to watch on YouTube`;
    } else if (skipTriggered) {
      what = `${round(skip)}% swiped in the first 3 s on Instagram`;
    } else {
      what = `${round(stayed)}% stayed to watch on YouTube`;
    }
    return { key: 'opening', text: `Early viewing signal: ${what}. Review the first frame, the first line and the first useful detail together.` };
  }
  if (share !== null && share < rules.lowWatch) {
    return { key: 'middle', text: `Average viewing was ${pctText(share)} of the video. Use the retention graph to find where viewers left.` };
  }
  if ((skip === null || skip <= rules.goodSkip) && share !== null && share >= rules.goodWatch) {
    return { key: 'good', text: `Average viewing was ${pctText(share)} of the video. Compare with similar posts on the same platform and at the same age.` };
  }
  return { key: 'mixed', text: 'Mixed results. Sharpen the opening: put the viewer\'s gain or a surprise in the first line.' };
}

/** The newest value of each metric of each post: Map(post id → { metric: value }), in one query. */
function latestOf(db, postIds) {
  const out = new Map(postIds.map((id) => [id, {}]));
  if (!postIds.length) return out;
  const rows = db.all(`SELECT post_id, metric, value FROM metric_observations WHERE post_id IN (${postIds.map(() => '?').join(',')}) AND metric != 'retention_curve' ORDER BY collected_at DESC, id DESC`, ...postIds);
  for (const r of rows) {
    const acc = out.get(r.post_id);
    if (!(r.metric in acc)) out.set(r.post_id, { ...acc, [r.metric]: r.value });
  }
  return out;
}

/** When each post's newest VIEWS reading was taken (the other numbers on a video page come from other, often older, readings): Map(post id → ISO time), missing for a post with no views reading yet. */
function latestReadingAt(db, postIds) {
  const out = new Map();
  if (!postIds.length) return out;
  const rows = db.all(`SELECT post_id, MAX(collected_at) AS at FROM metric_observations WHERE post_id IN (${postIds.map(() => '?').join(',')}) AND metric IN ('views', 'plays') GROUP BY post_id`, ...postIds);
  for (const r of rows) out.set(r.post_id, r.at);
  return out;
}

/** The numbers a verdict is read from, per platform (platformStats). */
const WATCH_METRICS = Object.freeze({
  instagram: ['reels_skip_rate', 'ig_reels_avg_watch_time'],
  youtube: ['stayedToWatchPct', 'averageViewPercentage', 'averageViewDuration'],
  facebook: ['fb_reels_avg_watch_time'],
});

/** How old each post's watching numbers are: of the newest reading of each, the OLDEST (never shown younger than it is). Map(post id → ISO time). */
function watchReadingAt(db, posts) {
  const out = new Map();
  if (!posts.length) return out;
  const metrics = Object.values(WATCH_METRICS).flat();
  const rows = db.all(`SELECT post_id, metric, MAX(collected_at) AS at FROM metric_observations WHERE post_id IN (${posts.map(() => '?').join(',')}) AND metric IN (${metrics.map(() => '?').join(',')}) GROUP BY post_id, metric`, ...posts.map((p) => p.id), ...metrics);
  const platformOf = new Map(posts.map((p) => [p.id, p.platform]));
  for (const r of rows) {
    if (!WATCH_METRICS[platformOf.get(r.post_id)]?.includes(r.metric)) continue;
    const kept = out.get(r.post_id);
    if (!kept || Date.parse(r.at) < Date.parse(kept)) out.set(r.post_id, r.at);
  }
  return out;
}

/** The middle values of a list of videos: Instagram swipe and share watched, views on each platform. */
function middles(videos) {
  const of = (platform, key) => median(videos.map((v) => v.platforms[platform]?.[key]).filter((x) => x !== null && x !== undefined));
  return { igSkip: of('instagram', 'skip'), igShare: of('instagram', 'share'), igAvgS: of('instagram', 'avgS'), igViews: of('instagram', 'views'), ytViews: of('youtube', 'views'), ytStayed: of('youtube', 'stayed') };
}

/**
 * Every video the app published, newest first: { title, publishedAt, durationS, speaker, platforms: { youtube,
 * instagram, facebook }, verdict }, with his middle values (`median`) and the same by who spoke (`bySpeaker`: kinds
 * with fewer than WHY.minGroup videos are marked `early`).
 */
export function whyViews(db, { rules = WHY } = {}) {
  if (rules !== WHY) return computeWhyViews(db, rules);
  // Today asks /api/brief and /api/my-videos back to back, and both read the whole history (~30 ms each). The result
  // is kept while nothing was written: total_changes() moves on any write on this connection, data_version on any
  // commit by another one (the worker). Frozen: one caller cannot change what the next one gets.
  const mark = `${db.get('SELECT total_changes() AS n').n}:${db.get('PRAGMA data_version').data_version}`;
  const kept = lastResult.get(db);
  if (kept?.mark === mark) return kept.result;
  const result = deepFreeze(computeWhyViews(db, rules));
  lastResult.set(db, { mark, result });
  return result;
}

const lastResult = new WeakMap(); // db → { mark, result } with the default rules

function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.values(value).forEach(deepFreeze);
    Object.freeze(value);
  }
  return value;
}

function computeWhyViews(db, rules) {
  const posts = db.all(`SELECT p.id, p.content_id, p.platform, p.published_at, p.version_id, c.title, a.render_id,
      CASE WHEN a.render_id IS NOT NULL THEN r.duration_s
        WHEN (SELECT COUNT(*) FROM renders x WHERE x.version_id = p.version_id AND x.status IN ('succeeded', 'pruned')) = 1
        THEN (SELECT x.duration_s FROM renders x WHERE x.version_id = p.version_id AND x.status IN ('succeeded', 'pruned')) END AS film_s
    FROM posts p JOIN content_items c ON c.id = p.content_id LEFT JOIN approvals a ON a.id = p.approval_id LEFT JOIN renders r ON r.id = a.render_id
    WHERE p.state = 'published' ORDER BY p.published_at`);
  const latest = latestOf(db, posts.map((p) => p.id));
  const readAt = latestReadingAt(db, posts.map((p) => p.id));
  const watchedAt = watchReadingAt(db, posts);
  const byContent = new Map();
  for (const p of posts) byContent.set(p.content_id, [...(byContent.get(p.content_id) ?? []), p]);
  const videos = [...byContent.values()].map((list) => {
    const first = list[0];
    // Who spoke and how long it is: the version its latest post sent (a newer version republished replaces the older).
    // How much was watched is counted on each post's own film (film_s): another platform may have got another cut. When the approval names no film, it is the version's only finished one (a cleaned-up film was finished too).
    const latestPost = list.at(-1);
    const render = (latestPost.render_id && db.get('SELECT duration_s, tts_provider FROM renders WHERE id = ?', latestPost.render_id))
      || db.get("SELECT duration_s, tts_provider FROM renders WHERE version_id = ? AND status = 'succeeded' ORDER BY created_at DESC LIMIT 1", latestPost.version_id) || null;
    const pkg = parseJson(db.get('SELECT package_json FROM content_versions WHERE id = ?', latestPost.version_id)?.package_json, {});
    const durationS = Number.isFinite(render?.duration_s) ? round(render.duration_s, 1) : null;
    const platforms = Object.fromEntries(list.map((p) => [p.platform, { postId: p.id, at: readAt.get(p.id) ?? null, watchAt: watchedAt.get(p.id) ?? null, ...platformStats(p.platform, latest.get(p.id) ?? {}, p.film_s) }]));
    const video = { contentId: first.content_id, title: first.title, publishedAt: first.published_at, durationS, speaker: speakerOf(pkg, render), platforms };
    return { ...video, verdict: verdictOf(video, rules) };
  }).reverse();
  const kinds = [...new Set(videos.map((v) => v.speaker))];
  const bySpeaker = kinds.map((kind) => {
    const group = videos.filter((v) => v.speaker === kind);
    return { kind, label: SPEAKERS[kind] ?? kind, videos: group.length, early: group.length < rules.minGroup, ...middles(group) };
  });
  return { videos, median: middles(videos), bySpeaker, speakers: SPEAKERS, rules };
}

/** Each published video's verdict for Home's cards: Map(content id → { key, text }). */
export function verdictsByContent(db) {
  return new Map(whyViews(db).videos.map((v) => [v.contentId, v.verdict]));
}
