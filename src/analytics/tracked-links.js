// Posts made outside the app (another editor, uploaded straight in YouTube Studio or Instagram):
// paste the link in Results → Published links and the app follows its numbers.
// Tracking is not approval: these rows never touch content items, approvals or publishing, and
// they stay out of the learning (which needs the app's own script and series).
// YouTube's public counts (views, likes, comments) come once a day from your Data API key; the
// rest is typed from Studio / Insights. Nothing is estimated: an unknown number stays unknown.
import { conflict, invalid, notFound } from '../core/errors.js';
import { hoursBetween, newId, nowIso } from '../core/util.js';
import { createYoutubePublic } from '../research/youtube-public.js';
import { parsePostUrl } from '../publishing/post-url.js';
import { NUMBER_FIELDS, parseNumberValues } from './manual-numbers.js';

const CANONICAL_URL = {
  youtube: (id) => `https://www.youtube.com/shorts/${id}`,
  instagram: (id) => `https://www.instagram.com/reel/${id}/`,
};
const MAX_TITLE = 200;
const API_BATCH = 50; // videos per Data API call (1 quota unit)
const PUBLIC_COUNTS = ['views', 'likes', 'comments'];
const OLDEST_POST_DAYS = 5 * 365;

function cleanPublishedAt(value) {
  if (value === undefined || value === null || value === '') return null;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) throw invalid('Posted on: use a date like 2026-10-10');
  if (d.getTime() > Date.now() + 86_400_000) throw invalid('Posted on is in the future');
  // A slip like 1970 would put every number at the wrong post age (check-ins compare same-age numbers).
  if (d.getTime() < Date.now() - OLDEST_POST_DAYS * 86_400_000) throw invalid('Posted on is too far in the past: use the real date');
  return d.toISOString();
}

/** Newest value of each metric for one link: { views: { value, at, source }, … }. */
function latestNumbers(db, id) {
  const rows = db.all("SELECT metric, value, collected_at, source FROM metric_observations WHERE post_id = ? AND metric != 'retention_curve' ORDER BY collected_at DESC, id DESC", id);
  return rows.reduce((acc, r) => (acc[r.metric] ? acc : { ...acc, [r.metric]: { value: r.value, at: r.collected_at, source: r.source } }), {});
}

function present(db, row) {
  return {
    id: row.id,
    platform: row.platform,
    remoteId: row.remote_id,
    url: row.url,
    title: row.title,
    publishedAt: row.published_at,
    durationSeconds: row.duration_s,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    latest: latestNumbers(db, row.id),
    unavailable: db.all('SELECT metric, reason, checked_at FROM metric_unavailable WHERE post_id = ?', row.id),
    fields: NUMBER_FIELDS[row.platform] ?? [],
    videoFile: row.video_file ?? null,
  };
}

function getRow(db, id) {
  const row = db.get('SELECT * FROM tracked_links WHERE id = ?', id);
  if (!row) throw notFound('Tracked link');
  return row;
}

export function addTrackedLink(db, { platform, url, title = '', publishedAt = null } = {}) {
  const { remoteId } = parsePostUrl(platform, String(url ?? '').trim());
  if (db.get('SELECT id FROM tracked_links WHERE platform = ? AND remote_id = ?', platform, remoteId)) throw conflict('This post is already tracked');
  const name = String(title ?? '').trim();
  if (name.length > MAX_TITLE) throw invalid(`Title: at most ${MAX_TITLE} characters`);
  const id = newId('trk');
  const now = nowIso();
  db.run('INSERT INTO tracked_links (id, platform, remote_id, url, title, published_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    id, platform, remoteId, CANONICAL_URL[platform](remoteId), name || null, cleanPublishedAt(publishedAt), now, now);
  return present(db, getRow(db, id));
}

export function listTrackedLinks(db) {
  return db.all('SELECT * FROM tracked_links ORDER BY COALESCE(published_at, created_at) DESC').map((row) => present(db, row));
}

/** The numbers you typed from YouTube Studio / Instagram Insights for one tracked link. */
export function recordTrackedNumbers(db, id, { values = {} } = {}) {
  const link = getRow(db, id);
  const rows = parseNumberValues(link.platform, values);
  const age = link.published_at ? hoursBetween(link.published_at, new Date()) : null;
  db.tx(() => {
    for (const r of rows) {
      db.run('INSERT INTO metric_observations (post_id, platform, metric, value, collected_at, post_age_hours, snapshot_label, source) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', id, link.platform, r.metric, r.value, nowIso(), age, 'manual', 'manual_form');
    }
    db.run('UPDATE tracked_links SET updated_at = ? WHERE id = ?', nowIso(), id);
  });
  return { saved: rows.length };
}

function storePublicCounts(db, link, video) {
  const publishedAt = link.published_at ?? video.publishedAt ?? null;
  const age = publishedAt ? hoursBetween(publishedAt, new Date()) : null;
  db.tx(() => {
    for (const m of PUBLIC_COUNTS.filter((k) => Number.isFinite(video[k]))) {
      db.run('INSERT INTO metric_observations (post_id, platform, metric, value, collected_at, post_age_hours, snapshot_label, source) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', link.id, 'youtube', m, video[m], nowIso(), age, 'daily', 'public_api');
    }
    // Your own title and date win; YouTube fills only what you left empty.
    db.run('UPDATE tracked_links SET title = COALESCE(title, ?), published_at = COALESCE(published_at, ?), duration_s = COALESCE(duration_s, ?), updated_at = ? WHERE id = ?',
      video.title || null, video.publishedAt ?? null, video.durationSeconds ?? null, nowIso(), link.id);
    db.run("DELETE FROM metric_unavailable WHERE post_id = ? AND metric = '*'", link.id);
  });
}

/** Public counts of every tracked YouTube link. `statsLookup(ids)` = the Data API's videos.list. */
export async function refreshTrackedYoutube(db, statsLookup) {
  const links = db.all("SELECT * FROM tracked_links WHERE platform = 'youtube' ORDER BY created_at");
  let updated = 0;
  const missing = [];
  for (let i = 0; i < links.length; i += API_BATCH) {
    const part = links.slice(i, i + API_BATCH);
    const found = new Map((await statsLookup(part.map((l) => l.remote_id))).map((v) => [v.videoId, v]));
    for (const link of part) {
      const video = found.get(link.remote_id);
      if (video) {
        storePublicCounts(db, link, video);
        updated += 1;
      } else {
        missing.push(link.id);
        db.run('INSERT OR REPLACE INTO metric_unavailable (post_id, platform, metric, reason, checked_at) VALUES (?, ?, ?, ?, ?)', link.id, 'youtube', '*', 'YouTube did not return this video (private, deleted, or a wrong link)', nowIso());
      }
    }
  }
  return { updated, missing };
}

/** The daily job: needs the Data API key (Setup → Secrets) and at least one tracked YouTube link. */
export async function refreshTrackedLinksJob({ db, secrets, settings, log = () => {} }) {
  if (!secrets?.has('youtube_api_key')) return { skipped: 'no YouTube Data API key' };
  if (!db.get("SELECT id FROM tracked_links WHERE platform = 'youtube' LIMIT 1")) return { skipped: 'no tracked YouTube links' };
  const yt = createYoutubePublic({ db, apiKey: await secrets.get('youtube_api_key'), timeZone: settings.publishing.timezone });
  const result = await refreshTrackedYoutube(db, (ids) => yt.videoStats(ids));
  log(`Tracked links: YouTube counts for ${result.updated} video(s)${result.missing.length ? `, ${result.missing.length} not returned` : ''}`);
  return result;
}

/** Which file in the "my videos" folder this post is (null = none); the folder check is in my-videos.js. */
export function setTrackedVideoFile(db, id, file) {
  getRow(db, id);
  db.run('UPDATE tracked_links SET video_file = ?, updated_at = ? WHERE id = ?', file || null, nowIso(), id);
  return present(db, getRow(db, id));
}

const PLATFORM_ORDER = { youtube: 0, instagram: 1 };

function stayedOrSkip(latest, platform) {
  if (platform === 'youtube' && latest.stayedToWatchPct) return `${latest.stayedToWatchPct.value}% stayed`;
  if (platform === 'instagram' && latest.reels_skip_rate) return `${latest.reels_skip_rate.value}% skip`;
  return null;
}

/**
 * The posts behind each video file, for the Home cards: Map(file name → [post]), YouTube before
 * Instagram. One video posted on both platforms = one file with two posts.
 */
export function postsByVideoFile(db) {
  const rows = db.all('SELECT * FROM tracked_links WHERE video_file IS NOT NULL')
    .sort((a, b) => (PLATFORM_ORDER[a.platform] ?? 9) - (PLATFORM_ORDER[b.platform] ?? 9));
  const groups = new Map();
  for (const row of rows) {
    const latest = latestNumbers(db, row.id);
    const post = { id: row.id, platform: row.platform, url: row.url, title: row.title, publishedAt: row.published_at, views: latest.views?.value ?? null, likes: latest.likes?.value ?? null, stayed: stayedOrSkip(latest, row.platform) };
    groups.set(row.video_file, [...(groups.get(row.video_file) ?? []), post]);
  }
  return groups;
}

export function removeTrackedLink(db, id) {
  getRow(db, id);
  db.tx(() => {
    db.run('DELETE FROM metric_observations WHERE post_id = ?', id);
    db.run('DELETE FROM metric_unavailable WHERE post_id = ?', id);
    db.run('DELETE FROM tracked_links WHERE id = ?', id);
  });
  return { removed: true };
}
