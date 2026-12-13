// After a manual post (export mode): is the YouTube link really public, which check-in numbers
// (24 h, 72 h, 7 days) are still missing, and the numbers you type in from YouTube Studio or
// Instagram Insights. Never invents a number: an empty field is skipped, not stored as 0.
import { invalid, notFound } from '../core/errors.js';
import { hoursBetween, nowIso } from '../core/util.js';
import { snapshotAt } from './collect.js';

// What YouTube Studio / Instagram Insights show for one post, and how each is stored.
export const NUMBER_FIELDS = Object.freeze({
  youtube: [
    { key: 'shownInFeed', label: 'Shown in feed', integer: true },
    { key: 'views', label: 'Views' },
    // Shorts: Studio → Engagement → "How viewers engaged" (stayed vs swiped away). Not in the API.
    { key: 'stayedPct', label: 'Stayed to watch %', metric: 'stayedToWatchPct', max: 100 },
    { key: 'averageViewPercentage', label: 'Average % viewed' },
    { key: 'averageViewDuration', label: 'Average view duration (seconds)' },
    { key: 'likes', label: 'Likes' },
    { key: 'comments', label: 'Comments' },
    { key: 'shares', label: 'Shares' },
    { key: 'subscribersGained', label: 'Subscribers gained' },
  ],
  instagram: [
    { key: 'views', label: 'Views' },
    { key: 'avgWatchSeconds', label: 'Average watch time (seconds)', metric: 'ig_reels_avg_watch_time', scale: 1000 },
    { key: 'reach', label: 'Accounts reached (Viewers)' },
    { key: 'skipRate', label: 'Skip rate %', metric: 'reels_skip_rate', max: 100 },
    { key: 'likes', label: 'Likes' },
    { key: 'comments', label: 'Comments' },
    { key: 'shares', label: 'Shares' },
    { key: 'saved', label: 'Saves' },
    { key: 'follows', label: 'Follows' },
  ],
  // Facebook Page → Professional dashboard (Meta Business Suite) → Content → the reel.
  facebook: [
    { key: 'views', label: 'Plays' },
    { key: 'avgWatchSeconds', label: 'Average watch time (seconds)', metric: 'fb_reels_avg_watch_time', scale: 1000 },
    { key: 'reach', label: 'Reach' },
    { key: 'likes', label: 'Reactions' },
    { key: 'comments', label: 'Comments' },
    { key: 'shares', label: 'Shares' },
    { key: 'follows', label: 'Follows' },
  ],
});
// What learning needs most: how many saw it and how much of it they watched. A check-in stays
// open until these are known.
const KEY_METRICS = Object.freeze({ youtube: ['views', 'averageViewPercentage'], instagram: ['views', 'ig_reels_avg_watch_time'], facebook: ['views', 'fb_reels_avg_watch_time'] });
// A check-in is asked for until the post is three times that age (24 h → until 72 h).
const STOP_ASKING_AFTER = 3;
const OEMBED = 'https://www.youtube.com/oembed';
// No post of this channel gets near this; a larger number is a typing slip.
const MAX_VALUE = 1e10;

/** Visibility from the Data API when available. oEmbed alone proves reachability, not public visibility. */
export async function verifyYoutubePost(url, { fetchImpl = (...a) => fetch(...a), statusLookup = null } = {}) {
  if (statusLookup) {
    try {
      const u = new URL(url);
      const id = u.hostname === 'youtu.be' ? u.pathname.slice(1) : u.searchParams.get('v') ?? u.pathname.split('/')[2];
      if (!/^[\w-]{11}$/.test(id ?? '')) return { status: 'unknown' };
      const video = await statusLookup(id);
      if (video && ['public', 'unlisted', 'private'].includes(video.privacyStatus)) {
        const status = video.privacyStatus !== 'public' ? 'not_public'
          : video.uploadStatus === 'processed' ? 'public'
          : video.uploadStatus === 'uploaded' ? 'processing' : 'unknown';
        return { status, privacyStatus: video.privacyStatus, title: String(video.title ?? '').slice(0, 200), channel: String(video.channel ?? '').slice(0, 100) };
      }
    } catch {
      // A quota/network/permission problem must not undo the user's recorded post or claim it is public.
    }
  }
  try {
    const res = await fetchImpl(`${OEMBED}?${new URLSearchParams({ url, format: 'json' })}`, { signal: AbortSignal.timeout(10_000), headers: { Accept: 'application/json' } });
    if (res.status === 200) {
      const body = await res.json();
      return { status: 'reachable', title: String(body?.title ?? '').slice(0, 200), channel: String(body?.author_name ?? '').slice(0, 100) };
    }
    if ([400, 401, 403, 404].includes(res.status)) return { status: 'unavailable' };
    return { status: 'unknown' };
  } catch {
    return { status: 'unknown' }; // offline or YouTube did not answer: the link stays "not verified"
  }
}

/** [{ metric, value }] from the boxes you filled in; an empty box is skipped, never stored as 0. */
export function parseNumberValues(platform, values = {}) {
  // A Map, not a plain object: "constructor" or "toString" must be unknown numbers, not inherited fields.
  const fields = new Map((NUMBER_FIELDS[platform] ?? []).map((f) => [f.key, f]));
  const rows = [];
  for (const [key, raw] of Object.entries(values ?? {})) {
    const f = fields.get(key);
    if (!f) throw invalid(`Unknown ${platform} number "${key}"`);
    if (raw === '' || raw === null || raw === undefined) continue;
    if (typeof raw === 'string' && raw.trim() === '') continue;
    // Only a number or number text: Number(false), Number([]) and Number(true) would quietly store 0 or 1.
    if (typeof raw !== 'number' && typeof raw !== 'string') throw invalid(`${f.label} must be a number, 0 or more`);
    const n = Number(raw);
    if (!Number.isFinite(n) || n < 0) throw invalid(`${f.label} must be a number, 0 or more`);
    if (n > (f.max ?? MAX_VALUE)) throw invalid(f.max ? `${f.label} is at most ${f.max}` : `${f.label} is too large: check the number`);
    if (f.integer && !Number.isInteger(n)) throw invalid(`${f.label} must be a whole number`);
    rows.push({ metric: f.metric ?? key, value: Math.round(n * (f.scale ?? 1) * 100) / 100 });
  }
  return rows;
}

/** Store the numbers you typed for one check-in (`label`: "24h", "72h", "168h" or "manual"). */
export function recordNumbers(db, postId, { label = 'manual', values = {} } = {}, observation) {
  const post = db.get('SELECT * FROM posts WHERE id = ?', postId);
  if (!post) throw notFound('Post');
  if (!post.published_at) throw invalid('This post is not published yet');
  if (!/^(\d{1,4}h|manual)$/.test(String(label))) throw invalid('Unknown check-in');
  const rows = parseNumberValues(post.platform, values);
  const age = observation?.ageHours ?? hoursBetween(post.published_at, new Date());
  const collectedAt = observation?.collectedAt ?? nowIso();
  db.tx(() => {
    for (const r of rows) {
      db.run('INSERT INTO metric_observations (post_id, platform, metric, value, collected_at, post_age_hours, snapshot_label, source) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', postId, post.platform, r.metric, r.value, collectedAt, age, label, 'manual_form');
      db.run('DELETE FROM metric_unavailable WHERE post_id = ? AND metric IN (?, ?)', postId, r.metric, '*');
    }
  });
  return { saved: rows.length };
}

/** Metrics already known for one check-in: given for that label, or observed near that age. */
function knownFor(db, postId, hours) {
  const labelled = db.all('SELECT DISTINCT metric FROM metric_observations WHERE post_id = ? AND snapshot_label = ?', postId, `${hours}h`).map((r) => r.metric);
  return new Set([...labelled, ...Object.keys(snapshotAt(db, postId, hours).values)]);
}

export const fieldLabel = (platform, metric) => (NUMBER_FIELDS[platform] ?? []).find((f) => (f.metric ?? f.key) === metric)?.label ?? metric;

/**
 * Posts made outside the app (Results → Published links) with an open check-in, same rules as app
 * posts: [{ trackedId, title, platform, url, label, ageHours, missing, missingLabels }]. A link with
 * no posted date has no check-ins (its age is unknown).
 */
export function trackedNumbersDue(db, settings, now = new Date(), { auto = {} } = {}) {
  const links = db.all('SELECT id, platform, url, title, remote_id, published_at FROM tracked_links WHERE published_at IS NOT NULL ORDER BY published_at');
  const due = [];
  for (const l of links) {
    const age = hoursBetween(l.published_at, now);
    // Only the latest open check-in: numbers typed today are today's totals, so an older check-in
    // cannot be filled honestly any more. Numbers that arrive by themselves (`auto`) are not asked.
    const label = openCheckIn(settings.analytics.snapshotAgesHours, age);
    if (!label) continue;
    const known = knownFor(db, l.id, Number.parseInt(label, 10));
    const missing = (KEY_METRICS[l.platform] ?? []).filter((m) => !known.has(m) && !(auto[l.platform] ?? []).includes(m));
    if (missing.length) due.push({ trackedId: l.id, title: l.title ?? l.remote_id, platform: l.platform, url: l.url, label, ageHours: Math.round(age), missing, missingLabels: missing.map((m) => fieldLabel(l.platform, m)) });
  }
  return due;
}

/** The latest check-in still open at this post age ("24h" from 24 h until 72 h …), or null. */
export function openCheckIn(ages, ageHours) {
  const open = [...ages].sort((a, b) => b - a).find((h) => ageHours >= h && ageHours <= h * STOP_ASKING_AFTER);
  return open ? `${open}h` : null;
}

/**
 * Published posts with an open check-in: [{ postId, title, platform, url, label, ageHours, missing, fields }].
 * `postIds` limits it to those posts (one video's page needs only its own).
 */
export function numbersDue(db, settings, now = new Date(), { postIds = null } = {}) {
  const all = db.all("SELECT p.id, p.platform, p.remote_url, p.published_at, c.title FROM posts p JOIN content_items c ON c.id = p.content_id WHERE p.state = 'published' AND p.published_at IS NOT NULL ORDER BY p.published_at");
  const posts = postIds ? all.filter((p) => postIds.includes(p.id)) : all;
  const ages = [...settings.analytics.snapshotAgesHours].sort((a, b) => a - b);
  const due = [];
  for (const p of posts) {
    const age = hoursBetween(p.published_at, now);
    for (const h of ages) {
      if (age < h || age > h * STOP_ASKING_AFTER) continue;
      const known = knownFor(db, p.id, h);
      const missing = (KEY_METRICS[p.platform] ?? []).filter((m) => !known.has(m));
      if (missing.length) due.push({ postId: p.id, title: p.title, platform: p.platform, url: p.remote_url, label: `${h}h`, ageHours: Math.round(age), missing, fields: NUMBER_FIELDS[p.platform] });
    }
  }
  return due;
}
