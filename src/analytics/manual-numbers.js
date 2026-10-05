// After a manual post (export mode): is the YouTube link really public, which check-in numbers
// (24 h, 72 h, 7 days) are still missing, and the numbers you type in from YouTube Studio or
// Instagram Insights. Never invents a number: an empty field is skipped, not stored as 0.
import { invalid, notFound } from '../core/errors.js';
import { hoursBetween, nowIso } from '../core/util.js';
import { snapshotAt } from './collect.js';

// What YouTube Studio / Instagram Insights show for one post, and how each is stored.
export const NUMBER_FIELDS = Object.freeze({
  youtube: [
    { key: 'views', label: 'Views' },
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
    { key: 'reach', label: 'Accounts reached' },
    { key: 'likes', label: 'Likes' },
    { key: 'comments', label: 'Comments' },
    { key: 'shares', label: 'Shares' },
    { key: 'saved', label: 'Saves' },
    { key: 'follows', label: 'Follows' },
  ],
});
// What learning needs most: how many saw it and how much of it they watched. A check-in stays
// open until these are known.
const KEY_METRICS = Object.freeze({ youtube: ['views', 'averageViewPercentage'], instagram: ['views', 'ig_reels_avg_watch_time'] });
// A check-in is asked for until the post is three times that age (24 h → until 72 h).
const STOP_ASKING_AFTER = 3;
const OEMBED = 'https://www.youtube.com/oembed';
// No post of this channel gets near this; a larger number is a typing slip.
const MAX_VALUE = 1e10;

/** Whether YouTube shows this video publicly: { status: public | not_public | not_found | unknown, title?, channel? }. */
export async function verifyYoutubePost(url, { fetchImpl = (...a) => fetch(...a) } = {}) {
  try {
    const res = await fetchImpl(`${OEMBED}?${new URLSearchParams({ url, format: 'json' })}`, { signal: AbortSignal.timeout(10_000), headers: { Accept: 'application/json' } });
    if (res.status === 200) {
      const body = await res.json();
      return { status: 'public', title: String(body?.title ?? '').slice(0, 200), channel: String(body?.author_name ?? '').slice(0, 100) };
    }
    if (res.status === 401 || res.status === 403) return { status: 'not_public' };
    if (res.status === 400 || res.status === 404) return { status: 'not_found' };
    return { status: 'unknown' };
  } catch {
    return { status: 'unknown' }; // offline or YouTube did not answer: the link stays "not verified"
  }
}

/** Store the numbers you typed for one check-in (`label`: "24h", "72h", "168h" or "manual"). */
export function recordNumbers(db, postId, { label = 'manual', values = {} } = {}) {
  const post = db.get('SELECT * FROM posts WHERE id = ?', postId);
  if (!post) throw notFound('Post');
  if (!post.published_at) throw invalid('This post is not published yet');
  if (!/^(\d{1,4}h|manual)$/.test(String(label))) throw invalid('Unknown check-in');
  const fields = Object.fromEntries((NUMBER_FIELDS[post.platform] ?? []).map((f) => [f.key, f]));
  const rows = [];
  for (const [key, raw] of Object.entries(values ?? {})) {
    const f = fields[key];
    if (!f) throw invalid(`Unknown ${post.platform} number "${key}"`);
    if (raw === '' || raw === null || raw === undefined) continue;
    const n = Number(raw);
    if (!Number.isFinite(n) || n < 0) throw invalid(`${f.label} must be a number, 0 or more`);
    if (n > MAX_VALUE) throw invalid(`${f.label} is too large: check the number`);
    rows.push({ metric: f.metric ?? key, value: Math.round(n * (f.scale ?? 1) * 100) / 100 });
  }
  const age = hoursBetween(post.published_at, new Date());
  db.tx(() => {
    for (const r of rows) {
      db.run('INSERT INTO metric_observations (post_id, platform, metric, value, collected_at, post_age_hours, snapshot_label, source) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', postId, post.platform, r.metric, r.value, nowIso(), age, label, 'manual_form');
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
