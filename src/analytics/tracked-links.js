// Posts made outside the app (another editor, uploaded straight in YouTube Studio or Instagram):
// paste the link in Results → Published links and the app follows its numbers.
// Tracking is not approval: these rows never touch content items, approvals or publishing, and
// they stay out of the learning (which needs the app's own script and series).
// YouTube's public counts (views, likes, comments) come once a day from your Data API key; the
// rest is typed from Studio / Insights. Nothing is estimated: an unknown number stays unknown.
import { conflict, invalid, notFound } from '../core/errors.js';
import { hoursBetween, newId, nowIso } from '../core/util.js';
import { createYoutubePublic } from '../research/youtube-public.js';
import { youtubeAccessToken, youtubeVideoMetrics } from '../publishing/youtube.js';
import { instagramInsights, instagramRecentMedia, instagramToken } from '../publishing/instagram.js';
import { facebookReelInsights, facebookToken } from '../publishing/facebook.js';
import { getAccount } from '../publishing/oauth.js';
import { parsePostUrl } from '../publishing/post-url.js';
import { networkCodes, notSentCodes } from '../publishing/http.js';
import { NUMBER_FIELDS, openCheckIn, parseNumberValues } from './manual-numbers.js';

const CANONICAL_URL = {
  youtube: (id) => `https://www.youtube.com/shorts/${id}`,
  instagram: (id) => `https://www.instagram.com/reel/${id}/`,
  facebook: (id) => `https://www.facebook.com/reel/${id}/`,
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
export function recordTrackedNumbers(db, id, { values = {}, ages = [] } = {}, observation) {
  const link = getRow(db, id);
  const rows = parseNumberValues(link.platform, values);
  const age = observation?.ageHours ?? (link.published_at ? hoursBetween(link.published_at, new Date()) : null);
  // Typed while a check-in is open (24 h, 72 h, 7 days): the numbers answer it, so it closes.
  const label = observation?.label ?? ((age !== null && openCheckIn(ages, age)) || 'manual');
  const collectedAt = observation?.collectedAt ?? nowIso();
  db.tx(() => {
    for (const r of rows) {
      db.run('INSERT INTO metric_observations (post_id, platform, metric, value, collected_at, post_age_hours, snapshot_label, source) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', id, link.platform, r.metric, r.value, collectedAt, age, label, 'manual_form');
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

function storeApiNumbers(db, link, platform, values, label = 'daily') {
  const age = link.published_at ? hoursBetween(link.published_at, new Date()) : null;
  db.tx(() => {
    for (const [metric, value] of Object.entries(values).filter(([, v]) => Number.isFinite(v))) {
      db.run('INSERT INTO metric_observations (post_id, platform, metric, value, collected_at, post_age_hours, snapshot_label, source) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', link.id, platform, metric, value, nowIso(), age, label, 'api');
    }
    db.run('UPDATE tracked_links SET updated_at = ? WHERE id = ?', nowIso(), link.id);
  });
}

const markUnavailable = (db, link, metric, reason) =>
  db.run('INSERT OR REPLACE INTO metric_unavailable (post_id, platform, metric, reason, checked_at) VALUES (?, ?, ?, ?, ?)', link.id, link.platform, metric, String(reason).slice(0, 300), nowIso());

/**
 * Instagram insights of tracked Reels (needs Instagram connected in Publishing). `lookup.media()` =
 * your recent media ({ id, shortcode, permalink }), asked once; `lookup.insights(mediaId)` =
 * { values, unavailable } with Instagram's own metric names (watch time in ms, like typed numbers).
 */
export async function refreshTrackedInstagram(db, lookup) {
  const links = db.all("SELECT * FROM tracked_links WHERE platform = 'instagram' ORDER BY created_at");
  if (!links.length) return { updated: 0, missing: [] };
  const media = await lookup.media();
  const idFor = (code) => media.find((m) => m.shortcode === code || String(m.permalink ?? '').includes(`/${code}/`))?.id ?? null;
  let updated = 0;
  const missing = [];
  for (const link of links) {
    const mediaId = idFor(link.remote_id);
    if (!mediaId) {
      missing.push(link.id);
      markUnavailable(db, link, '*', 'This Reel is not in the connected Instagram account\'s recent media (another account, or older than its last 200 posts): type its numbers instead');
      continue;
    }
    const { values, unavailable } = await lookup.insights(mediaId);
    storeApiNumbers(db, link, 'instagram', values);
    db.run("DELETE FROM metric_unavailable WHERE post_id = ? AND metric = '*'", link.id);
    for (const [metric, reason] of Object.entries(unavailable ?? {})) markUnavailable(db, link, metric, reason);
    updated += 1;
  }
  return { updated, missing };
}

/**
 * YouTube Analytics for tracked videos (needs the channel connected in Publishing): average % viewed,
 * average duration, shares, subscribers. `metricsFor(videoId, startDate)` = YouTube Analytics values.
 * "Stayed to watch" is not in the API: that one stays typed from Studio.
 */
export async function refreshTrackedYoutubeAnalytics(db, metricsFor) {
  const links = db.all("SELECT * FROM tracked_links WHERE platform = 'youtube' ORDER BY created_at");
  let updated = 0;
  const missing = [];
  for (const link of links) {
    const startDate = (link.published_at ?? link.created_at).slice(0, 10);
    try {
      const values = await metricsFor(link.remote_id, startDate);
      if (!Object.keys(values ?? {}).length) {
        markUnavailable(db, link, 'analytics', 'YouTube Analytics has no rows for this video yet (it lags a day or two)');
        continue;
      }
      storeApiNumbers(db, link, 'youtube', values);
      db.run("DELETE FROM metric_unavailable WHERE post_id = ? AND metric = 'analytics'", link.id);
      updated += 1;
    } catch (err) {
      if (err.code === 'missing_requirement') throw err; // the connection itself is broken: say so once
      missing.push(link.id);
      markUnavailable(db, link, 'analytics', `YouTube Analytics refused this video (${String(err.message).slice(0, 120)}): only videos of the connected channel have analytics`);
    }
  }
  return { updated, missing };
}

/**
 * Facebook numbers of tracked Reels (needs the Page connected in Publishing). `insightsFor(videoId)` = { values,
 * unavailable } with the app's Facebook metric names. Only Reels of the connected Page have numbers.
 */
export async function refreshTrackedFacebook(db, insightsFor) {
  const links = db.all("SELECT * FROM tracked_links WHERE platform = 'facebook' ORDER BY created_at");
  let updated = 0;
  const missing = [];
  for (const link of links) {
    try {
      const { values, unavailable } = await insightsFor(link.remote_id);
      storeApiNumbers(db, link, 'facebook', values);
      db.run("DELETE FROM metric_unavailable WHERE post_id = ? AND metric = '*'", link.id);
      for (const [metric, reason] of Object.entries(unavailable ?? {})) markUnavailable(db, link, metric, reason);
      updated += 1;
    } catch (err) {
      if (err.code === 'missing_requirement') throw err; // the connection itself is broken: say so once
      missing.push(link.id);
      markUnavailable(db, link, '*', `Facebook gave no numbers for this Reel (${String(err.message).slice(0, 120)}): only Reels of the connected Page have them, so type its numbers instead`);
    }
  }
  return { updated, missing };
}

/** What the daily refresh can use right now (for the Published links screen). */
export function trackedRefreshSources(db, secrets) {
  return {
    youtubeKey: Boolean(secrets?.has?.('youtube_api_key')),
    youtubeConnected: getAccount(db, 'youtube').status === 'connected',
    instagramConnected: getAccount(db, 'instagram').status === 'connected',
    facebookConnected: getAccount(db, 'facebook').status === 'connected',
  };
}

/**
 * The daily job (07:00, or Refresh numbers in Published links). Each source runs when it can and
 * says why when it cannot: YouTube public counts (Data API key), YouTube Analytics (channel
 * connected), Instagram insights (Instagram connected).
 */
export async function refreshTrackedLinksJob({ db, secrets, settings, log = () => {} }) {
  const has = (platform) => Boolean(db.get('SELECT id FROM tracked_links WHERE platform = ? LIMIT 1', platform));
  const src = trackedRefreshSources(db, secrets);
  const sources = [];
  if (has('youtube')) {
    sources.push(['youtube', src.youtubeKey ? async () => {
      const yt = createYoutubePublic({ db, apiKey: await secrets.get('youtube_api_key'), timeZone: settings.publishing.timezone });
      const r = await refreshTrackedYoutube(db, (ids) => yt.videoStats(ids));
      log(`Tracked links: YouTube counts for ${r.updated} video(s)${r.missing.length ? `, ${r.missing.length} not returned` : ''}`);
      return r;
    } : 'no YouTube Data API key (Setup → Secrets): views, likes and comments are not refreshed']);
    sources.push(['youtubeAnalytics', src.youtubeConnected ? async () => {
      const accessToken = await youtubeAccessToken({ db, secrets });
      const endDate = new Date().toISOString().slice(0, 10);
      // Views already come from the public counts when the key is set: stored once, not twice a day.
      const r = await refreshTrackedYoutubeAnalytics(db, async (videoId, startDate) => {
        const { views, ...rest } = await youtubeVideoMetrics({ accessToken, videoId, startDate, endDate });
        return src.youtubeKey ? rest : { views, ...rest };
      });
      log(`Tracked links: YouTube Analytics for ${r.updated} video(s)`);
      return r;
    } : 'YouTube channel is not connected (Publishing → Accounts): averages and shares are typed from Studio']);
  }
  if (has('instagram')) {
    sources.push(['instagram', src.instagramConnected ? async () => {
      const t = await instagramToken({ db, secrets });
      const version = settings.publishing.instagram.graphVersion;
      const r = await refreshTrackedInstagram(db, {
        media: () => instagramRecentMedia({ token: t.access_token, version, userId: t.user_id }),
        insights: (mediaId) => instagramInsights({ token: t.access_token, version, mediaId }),
      });
      log(`Tracked links: Instagram insights for ${r.updated} Reel(s)${r.missing.length ? `, ${r.missing.length} not found` : ''}`);
      return r;
    } : 'Instagram is not connected (Publishing → Instagram): its numbers are typed from Insights']);
  }
  if (has('facebook')) {
    sources.push(['facebook', src.facebookConnected ? async () => {
      const fb = await facebookToken({ secrets });
      const version = settings.publishing.facebook.graphVersion;
      const r = await refreshTrackedFacebook(db, (videoId) => facebookReelInsights({ token: fb.page_token, version, videoId }));
      log(`Tracked links: Facebook numbers for ${r.updated} Reel(s)${r.missing.length ? `, ${r.missing.length} not found` : ''}`);
      return r;
    } : 'Facebook Page is not connected (Publishing → Facebook): its numbers are typed from the Page\'s insights']);
  }
  if (!sources.length) return { skipped: 'no tracked links yet' };
  // Each source on its own: an expired YouTube login must not stop the Instagram numbers.
  const result = {};
  const failures = [];
  for (const [name, run] of sources) {
    if (typeof run === 'string') {
      result[name] = { skipped: run };
      continue;
    }
    try {
      result[name] = await run();
    } catch (err) {
      result[name] = { error: String(err.message).slice(0, 300) };
      failures.push([name, err]);
      log(`Tracked links: ${name} failed: ${err.message}`, null, 'warn');
    }
  }
  const ran = Object.values(result).filter((r) => !r.skipped);
  // Every source that could run failed: fail the job so the failure alert (Telegram) says so.
  if (ran.length && ran.every((r) => r.error)) throw trackedRefreshFailure(failures);
  return result;
}

/** After every source failed only for lack of internet, the next try waits this long (07:00: the laptop just woke). */
export const TRACKED_OFFLINE_RETRY_SEC = 15 * 60;

// Waiting can fix it only when nothing was sent: request() marks that details.notSent; a raw fetch carries the code on
// its cause. A timeout reached a slow platform: it stays final so the failure alert says so.
const offlineOnly = (err) => err?.details?.notSent === true || notSentCodes(networkCodes(err));

/** The job's error when every source failed ([[name, error]]): retryable later only when all of them were the network. */
export function trackedRefreshFailure(failures) {
  const message = `Refreshing tracked links failed: ${failures.map(([name, err]) => `${name}: ${err?.message ?? err}`).join('; ')}`.slice(0, 600);
  if (!failures.length || !failures.every(([, err]) => offlineOnly(err))) return new Error(message);
  return Object.assign(new Error(message), { retryable: true, details: { retryAfterSec: TRACKED_OFFLINE_RETRY_SEC } });
}

/** Which file in the "my videos" folder this post is (null = none); the folder check is in my-videos.js. */
export function setTrackedVideoFile(db, id, file) {
  getRow(db, id);
  db.run('UPDATE tracked_links SET video_file = ?, updated_at = ? WHERE id = ?', file || null, nowIso(), id);
  return present(db, getRow(db, id));
}

const PLATFORM_ORDER = { youtube: 0, instagram: 1, facebook: 2 };

function stayedOrSkip(latest, platform) {
  if (platform === 'youtube' && latest.stayedToWatchPct) return `${latest.stayedToWatchPct.value}% stayed`;
  if (platform === 'instagram' && latest.reels_skip_rate) return `${latest.reels_skip_rate.value}% skip`;
  return null;
}

/**
 * Each post's latest views and likes, and how many stayed (YouTube) or skipped (Instagram), for the Home cards:
 * Map(post id → { views, likes, stayed }) from ONE query, however many cards Home shows.
 */
export function postNumbersMany(db, posts) {
  const ids = [...new Set(posts.map((p) => p.id))];
  const latest = new Map(ids.map((id) => [id, {}]));
  if (ids.length) {
    const rows = db.all(`SELECT post_id, metric, value, collected_at, source FROM metric_observations WHERE post_id IN (${ids.map(() => '?').join(',')}) AND metric != 'retention_curve' ORDER BY collected_at DESC, id DESC`, ...ids);
    for (const r of rows) {
      const acc = latest.get(r.post_id);
      if (!acc[r.metric]) latest.set(r.post_id, { ...acc, [r.metric]: { value: r.value, at: r.collected_at, source: r.source } });
    }
  }
  return new Map(posts.map((p) => {
    const l = latest.get(p.id) ?? {};
    return [p.id, { views: l.views?.value ?? null, likes: l.likes?.value ?? null, stayed: stayedOrSkip(l, p.platform) }];
  }));
}

/** YouTube first, then Instagram, then Facebook. */
export const byPlatform = (a, b) => (PLATFORM_ORDER[a.platform] ?? 9) - (PLATFORM_ORDER[b.platform] ?? 9);

/**
 * The posts behind each video file, for the Home cards: Map(file name → [post]), YouTube before
 * Instagram. One video posted on both platforms = one file with two posts.
 */
export function postsByVideoFile(db) {
  const rows = db.all('SELECT * FROM tracked_links WHERE video_file IS NOT NULL').sort(byPlatform);
  const numbers = postNumbersMany(db, rows);
  const groups = new Map();
  for (const row of rows) {
    const post = { id: row.id, platform: row.platform, url: row.url, title: row.title, publishedAt: row.published_at, ...numbers.get(row.id) };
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
