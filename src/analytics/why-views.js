// "Views kam kyun?" (20 Oct, his ask: "meri videos par bahut kam views aa rahe hain, kyu?"): every video the app
// published, read the way the platforms read a Short or a Reel — did people leave in the first seconds (Instagram's
// 3-second skip rate, YouTube's "stayed to watch"), how much of it they watched, and whether it went past the first
// group of people a platform tries a new video on — next to his own middle values, and by who spoke (his face on
// camera, his recorded voice, an AI voice), so the kinds are compared on his own numbers. Only numbers the platforms
// gave: one that is missing is left out, and a kind with fewer than WHY.minGroup videos says it is too early.
import { parseJson } from '../core/util.js';

// YouTube view definition changed on 2026-08-27: views now count from the first frame of play
// (auto-play, hover, or click/tap), not from engagement. For before/after comparisons that cross
// this date, use engagedViews (unchanged) rather than views.
// Source: https://developers.google.com/youtube/analytics/revision_history (27 Aug 2026)
export const VIEW_DEF_CHANGE_DATE = '2026-08-27';

export const WHY = Object.freeze({
  hookSkip: 60, // Instagram: this many in 100 or more swiped away within 3 s = the opening lost them
  goodSkip: 45, // ...this many or fewer = the opening held
  hookStayed: 50, // YouTube Shorts: this many in 100 or fewer stayed to watch = the opening lost them
  lowWatch: 0.25, // watched less than a quarter of the video on average = the middle lost them
  goodWatch: 0.4,
  testBatch: 200, // views a new Short or Reel is first tried on; more = the platform showed it further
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

/** Who spoke in a video: his face on camera, an AI avatar, his recorded voice, an AI voice, or unknown (no render). */
export function speakerOf(pkg, render) {
  const mode = pkg?.presenter?.mode;
  if (mode === 'camera') return 'face';
  if (mode === 'avatar') return 'avatar';
  if (!render?.tts_provider) return 'unknown';
  return render.tts_provider === 'upload' ? 'voice' : 'ai';
}

/**
 * One platform's numbers for a video, from the newest value of each metric; `share` = how much
 * of it was watched.
 *
 * YouTube also includes:
 *   trafficSplit  — { LOCATION: views, total: sum } when traffic_* metrics were collected, else null.
 *                   SHORTS_FEED, SEARCH, WATCH, BROWSE, EMBEDDED, … (insightPlaybackLocationType).
 *   viewDefOld    — true when the video was published before VIEW_DEF_CHANGE_DATE (27 Aug 2026);
 *                   the platform now counts views from the first frame, so cross-date comparisons
 *                   should use engagedViews instead of views.
 */
export function platformStats(platform, latest, durationS, { publishedAt = null } = {}) {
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
    // View definition change flag (27 Aug 2026).
    const viewDefOld = publishedAt ? publishedAt.slice(0, 10) < VIEW_DEF_CHANGE_DATE : false;
    return {
      views: v('views'),
      stayed: v('stayedToWatchPct'),
      avgS,
      share: pct !== null ? Math.min(1, pct / 100) : ofLength(avgS),
      likes: v('likes'),
      comments: v('comments'),
      subs: v('subscribersGained'),
      trafficSplit,
      viewDefOld,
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
    return most
      ? { key: 'early', text: 'Only views so far. Watch time and skip rate (3-second hold, how much watched) arrive in 24–72 h.' }
      : { key: 'none', text: 'Numbers not in yet.' };
  }
  const skipTriggered = skip !== null && skip >= rules.hookSkip;
  const stayedTriggered = stayed !== null && stayed <= rules.hookStayed;
  if (skipTriggered || stayedTriggered) {
    let what;
    if (skipTriggered && stayedTriggered) {
      what = `${round(skip)}% swiped in the first 3 s and only ${round(stayed)}% stayed`;
    } else if (skipTriggered) {
      what = `${round(skip)}% swiped in the first 3 s`;
    } else {
      what = `only ${round(stayed)}% stayed`;
    }
    return { key: 'opening', text: `Opening lost people: ${what}. First frame and first line are the biggest factor.` };
  }
  if (share !== null && share < rules.lowWatch) {
    return { key: 'middle', text: `People stayed but left early: average ${pctText(share)} watched. The middle felt slow or less useful.` };
  }
  if ((skip === null || skip <= rules.goodSkip) && share !== null && share >= rules.goodWatch) {
    return most > rules.testBatch
      ? { key: 'good', text: `People stayed and watched (${pctText(share)}), and the platform pushed it further (${most} views). Make more with this opening and topic style.` }
      : { key: 'held', text: `People stayed and watched (${pctText(share)}), but it only reached ~${rules.testBatch} people so far. Give people a reason to share or comment, and give it a couple more days.` };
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
  const posts = db.all(`SELECT p.id, p.content_id, p.platform, p.published_at, p.version_id, c.title, a.render_id
    FROM posts p JOIN content_items c ON c.id = p.content_id LEFT JOIN approvals a ON a.id = p.approval_id
    WHERE p.state = 'published' ORDER BY p.published_at`);
  const latest = latestOf(db, posts.map((p) => p.id));
  const byContent = new Map();
  for (const p of posts) byContent.set(p.content_id, [...(byContent.get(p.content_id) ?? []), p]);
  const videos = [...byContent.values()].map((list) => {
    const first = list[0];
    // Who spoke and how long it is: the version its latest post sent (a newer version republished replaces the older).
    const latestPost = list.at(-1);
    const render = (latestPost.render_id && db.get('SELECT duration_s, tts_provider FROM renders WHERE id = ?', latestPost.render_id))
      || db.get("SELECT duration_s, tts_provider FROM renders WHERE version_id = ? AND status = 'succeeded' ORDER BY created_at DESC LIMIT 1", latestPost.version_id) || null;
    const pkg = parseJson(db.get('SELECT package_json FROM content_versions WHERE id = ?', latestPost.version_id)?.package_json, {});
    const durationS = Number.isFinite(render?.duration_s) ? round(render.duration_s, 1) : null;
    const platforms = Object.fromEntries(list.map((p) => [p.platform, { postId: p.id, ...platformStats(p.platform, latest.get(p.id) ?? {}, durationS, { publishedAt: p.published_at }) }]));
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
