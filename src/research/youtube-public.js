// Public YouTube data with an API key (no account access): search demand for topics and a
// competitor watch. Quota (YouTube Data API v3, checked 2026-10-02 at
// developers.google.com/youtube/v3/getting-started): search.list draws from its own bucket of
// 100 calls/day; videos/channels/playlistItems cost 1 unit each from the 10,000-unit pool.
// The app caps itself well below both so your project keeps headroom.
import { IntegrationError } from '../core/errors.js';
import { refuseOffline } from './fetch.js';
import { jaccard, keywords, localDate, newId, nowIso, parseJson } from '../core/util.js';

const API = 'https://www.googleapis.com/youtube/v3';
const DAILY_SEARCH_CAP = 60; // of 100 search calls/day
const DAILY_UNIT_CAP = 3000; // of 10,000 units/day for everything else
const QUOTA_KEY = 'youtube_public_quota';

function useQuota(db, endpoint, tz) {
  const today = localDate(new Date(), tz);
  const row = parseJson(db.get('SELECT value_json FROM settings WHERE key = ?', QUOTA_KEY)?.value_json, {});
  const fresh = row.date === today;
  const searches = fresh ? row.searches ?? 0 : 0;
  const units = fresh ? row.units ?? 0 : 0;
  const isSearch = endpoint === 'search';
  if (isSearch ? searches + 1 > DAILY_SEARCH_CAP : units + 1 > DAILY_UNIT_CAP) {
    throw new IntegrationError(`YouTube public-data budget for today is used up (${isSearch ? `${searches}/${DAILY_SEARCH_CAP} searches` : `${units}/${DAILY_UNIT_CAP} units`})`, { hint: "This is the app's own cap (well under YouTube's quota); it resets at local midnight." });
  }
  const next = { date: today, searches: searches + (isSearch ? 1 : 0), units: units + (isSearch ? 0 : 1) };
  db.run('INSERT INTO settings (key, value_json, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at', QUOTA_KEY, JSON.stringify(next), nowIso());
}

export function createYoutubePublic({ db, apiKey, timeZone = 'Asia/Kolkata', fetchImpl = (...a) => fetch(...a) }) {
  async function get(endpoint, params) {
    refuseOffline(API); // ASM_OFFLINE=1: refuse before quota and outside the retryable catch (no key in the message)
    useQuota(db, endpoint, timeZone);
    const qs = new URLSearchParams({ ...params, key: apiKey });
    let res;
    try {
      res = await fetchImpl(`${API}/${endpoint}?${qs}`, { signal: AbortSignal.timeout(15_000), headers: { Accept: 'application/json' } });
    } catch (err) {
      throw new IntegrationError(`YouTube ${endpoint} failed: ${String(err.message).split(apiKey).join('[key]')}`, { retryable: true });
    }
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      const reason = body?.error?.errors?.[0]?.reason ?? res.status;
      throw new IntegrationError(`YouTube ${endpoint}: ${String(body?.error?.message ?? reason).split(apiKey).join('[key]').slice(0, 200)}`, {
        retryable: res.status >= 500,
        hint: reason === 'quotaExceeded' ? 'Daily quota used up; it resets at midnight Pacific time.' : res.status === 400 || res.status === 403 ? 'Check the YouTube Data API key in Setup → Secrets and that "YouTube Data API v3" is enabled for its project.' : null,
      });
    }
    return body;
  }

  async function stats(ids) {
    if (!ids.length) return [];
    const body = await get('videos', { part: 'statistics,snippet,contentDetails', id: ids.slice(0, 50).join(','), maxResults: '50' });
    return (body.items ?? []).map((v) => ({
      videoId: v.id,
      title: v.snippet?.title ?? '',
      channel: v.snippet?.channelTitle ?? '',
      publishedAt: v.snippet?.publishedAt ?? null,
      views: Number(v.statistics?.viewCount ?? 0),
      // Hidden counts (a channel can hide likes) stay null rather than 0.
      likes: v.statistics?.likeCount === undefined ? null : Number(v.statistics.likeCount),
      comments: v.statistics?.commentCount === undefined ? null : Number(v.statistics.commentCount),
      durationSeconds: isoDuration(v.contentDetails?.duration),
    }));
  }

  // videos.batchGetStats (Data API, 3 Jun 2026): quota cost of 1 unit in its own granular quota
  // bucket (10,000 units/day, separate from the main pool). Use this for the regular stats pull
  // in collect.js so it does not compete with search, trending and competitor tracking calls.
  // Response: { items: [{ id, statistics: { viewCount, likeCount, commentCount } }], summary }
  // Authorization: not required for public videos (API key is enough).
  // Source: https://developers.google.com/youtube/v3/docs/videos/batchGetStats (Jun 2026)
  async function batchStats(ids) {
    if (!ids.length) return [];
    refuseOffline(API);
    const qs = new URLSearchParams({ part: 'statistics', id: ids.slice(0, 50).join(','), key: apiKey });
    let res;
    try {
      res = await fetchImpl(`${API}/videos/batchGetStats?${qs}`, {
        signal: AbortSignal.timeout(15_000),
        headers: { Accept: 'application/json' },
      });
    } catch (err) {
      throw new IntegrationError(`YouTube batchGetStats failed: ${String(err.message).split(apiKey).join('[key]')}`, { retryable: true });
    }
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      const reason = body?.error?.errors?.[0]?.reason ?? res.status;
      throw new IntegrationError(`YouTube batchGetStats: ${String(body?.error?.message ?? reason).split(apiKey).join('[key]').slice(0, 200)}`, {
        retryable: res.status >= 500,
        hint: reason === 'quotaExceeded'
          ? 'Daily batchGetStats quota used up; it resets at midnight Pacific time.'
          : (res.status === 400 || res.status === 403)
            ? 'Check the YouTube Data API key in Setup → Secrets.'
            : null,
      });
    }
    return (body.items ?? []).map((v) => ({
      videoId: v.id,
      // batchGetStats does not return title or channel — use videoStats when you need those.
      views: v.statistics?.viewCount === undefined ? null : Number(v.statistics.viewCount),
      likes: v.statistics?.likeCount === undefined ? null : Number(v.statistics.likeCount),
      comments: v.statistics?.commentCount === undefined ? null : Number(v.statistics.commentCount),
    }));
  }

  return {
    /** Public counts (views, likes, comments) of up to 50 videos, e.g. your own posts. */
    videoStats: stats,

    /**
     * Public counts (views, likes, comments) via videos.batchGetStats — uses its own quota
     * bucket (separate from the main 10 k/day pool), so it does not compete with search and
     * trending calls. Use this for the regular stats pull; use videoStats when you also need
     * the video title or channel name.
     */
    batchVideoStats: batchStats,

    /** Privacy and upload state of a video returned by YouTube; absent/private videos may not be returned. */
    async videoStatus(id) {
      const body = await get('videos', { part: 'status,snippet', id, maxResults: '1' });
      const v = (body.items ?? []).find(item => item.id === id);
      return v ? { privacyStatus: v.status?.privacyStatus ?? null, uploadStatus: v.status?.uploadStatus ?? null,
        title: v.snippet?.title ?? '', channel: v.snippet?.channelTitle ?? '' } : null;
    },

    /** Demand: how much recent short-form attention this topic gets (median views of the top 10). */
    async searchDemand(title, { days = 14, regionCode = 'IN' } = {}) {
      const kw = keywords(title).slice(0, 5);
      if (kw.length < 2) return { provider: 'youtube_search', available: false, reason: 'title too short to search' };
      const after = new Date(Date.now() - days * 86_400_000).toISOString();
      const search = await get('search', { part: 'id', type: 'video', videoDuration: 'short', order: 'viewCount', publishedAfter: after, q: kw.join(' '), maxResults: '10', regionCode, relevanceLanguage: 'en' });
      const videos = await stats((search.items ?? []).map((i) => i.id?.videoId).filter(Boolean));
      const relevant = videos.filter((v) => jaccard(kw, keywords(v.title)) >= 0.15);
      const views = relevant.map((v) => v.views).sort((a, b) => a - b);
      const medianViews = views.length ? views[Math.floor(views.length / 2)] : 0;
      return {
        provider: 'youtube_search', available: true, retrievedAt: nowIso(), windowDays: days, regionCode,
        matches: relevant.length, medianViews, topViews: views.at(-1) ?? 0,
        samples: relevant.sort((a, b) => b.views - a.views).slice(0, 3).map((v) => ({ title: v.title, channel: v.channel, views: v.views, url: `https://www.youtube.com/shorts/${v.videoId}` })),
        note: 'Top YouTube results (short videos, by views) published in the window; a signal of attention, not a promise of reach.',
      };
    },

    /**
     * YouTube's most popular videos in a region now, in one category (28 = Science & Technology), 1 unit:
     * [{ rank, videoId, title, channel, publishedAt, views }]. A category the chart does not keep for the region
     * (YouTube: "videoChartNotFound") falls back to the whole chart; the caller keeps what is in scope.
     */
    async trendingVideos({ regionCode = 'IN', categoryId = '28', max = 25 } = {}) {
      const base = { part: 'snippet,statistics', chart: 'mostPopular', regionCode, maxResults: String(Math.min(50, max)) };
      let body;
      try {
        body = await get('videos', categoryId ? { ...base, videoCategoryId: categoryId } : base);
      } catch (err) {
        if (!categoryId || !/chart|not found|notFound/i.test(err.message)) throw err;
        body = await get('videos', base);
      }
      return (body.items ?? []).map((v, i) => ({
        rank: i + 1,
        videoId: v.id,
        title: v.snippet?.title ?? '',
        channel: v.snippet?.channelTitle ?? '',
        publishedAt: v.snippet?.publishedAt ?? null,
        views: Number(v.statistics?.viewCount ?? 0),
      }));
    },

    /** Latest uploads of one channel (@handle, UC… id, or channel URL). */
    async channelUploads(ref, { max = 15 } = {}) {
      const parsed = parseChannelRef(ref);
      if (!parsed) return null;
      const ch = await get('channels', { part: 'contentDetails,snippet', ...(parsed.handle ? { forHandle: parsed.handle } : { id: parsed.id }) });
      const channel = ch.items?.[0];
      const uploads = channel?.contentDetails?.relatedPlaylists?.uploads;
      if (!uploads) return { ref, error: 'channel not found' };
      const pl = await get('playlistItems', { part: 'contentDetails', playlistId: uploads, maxResults: String(max) });
      const videos = await stats((pl.items ?? []).map((i) => i.contentDetails?.videoId).filter(Boolean));
      return { ref, channel: channel.snippet?.title ?? ref, videos };
    },
  };
}

export function parseChannelRef(ref) {
  const t = String(ref ?? '').trim();
  const url = t.match(/youtube\.com\/(@[\w.-]+|channel\/(UC[\w-]{22}))/i);
  if (url) return url[2] ? { id: url[2] } : { handle: url[1] };
  if (/^@[\w.-]{3,100}$/.test(t)) return { handle: t };
  if (/^UC[\w-]{22}$/.test(t)) return { id: t };
  return null;
}

function isoDuration(d) {
  const m = String(d ?? '').match(/^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/);
  return m ? Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0) : null;
}

/** Store competitor uploads (upsert by video id). */
export function saveCompetitorVideos(db, result) {
  for (const v of result.videos ?? []) {
    db.run(
      `INSERT INTO competitor_videos (id, channel, video_id, title, published_at, views, fetched_at) VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(video_id) DO UPDATE SET views = excluded.views, title = excluded.title, fetched_at = excluded.fetched_at`,
      newId('cv'), result.channel, v.videoId, v.title.slice(0, 200), v.publishedAt, v.views, nowIso()
    );
  }
}

/** Recent competitor shorts ranked by views per day; "outlier" = 3× the channel's median pace. */
export function competitorBoard(db, { days = 30 } = {}) {
  const since = new Date(Date.now() - days * 86_400_000).toISOString();
  const rows = db.all('SELECT * FROM competitor_videos WHERE published_at >= ? ORDER BY published_at DESC', since);
  const pace = (r) => r.views / Math.max(1, (Date.now() - new Date(r.published_at).getTime()) / 86_400_000);
  const byChannel = {};
  for (const r of rows) (byChannel[r.channel] ??= []).push(pace(r));
  const medianOf = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] ?? 0;
  return rows
    .map((r) => {
      const p = pace(r);
      const med = medianOf(byChannel[r.channel]);
      return { ...r, viewsPerDay: Math.round(p), channelMedianPerDay: Math.round(med), outlier: byChannel[r.channel].length >= 4 && p >= 3 * med, url: `https://www.youtube.com/watch?v=${r.video_id}` };
    })
    .sort((a, b) => b.viewsPerDay - a.viewsPerDay)
    .slice(0, 60);
}

/** Demand for an evergreen idea topic: a capped bonus on top of its sourced base score. */
export function applyEvergreenDemand(db, topicId, demand, weight = 0.12) {
  const t = db.get('SELECT score, score_breakdown_json, demand_json FROM topics WHERE id = ?', topicId);
  if (!t) return null;
  const breakdown = parseJson(t.score_breakdown_json, {});
  // Seeded idea scores carry a zero demand factor, so the first score is the base.
  const base = parseJson(t.demand_json, {}).baseScore ?? t.score;
  const factor = demand.available ? Math.min(1, Math.log10(1 + demand.medianViews) / 6) : 0;
  const score = Math.round(Math.min(1, base + weight * factor) * 1000) / 1000;
  const reason = demand.available ? `YouTube: median ${demand.medianViews.toLocaleString('en-IN')} views across ${demand.matches} recent matching shorts (${demand.windowDays} days, ${demand.regionCode})` : demand.reason;
  const next = { ...breakdown, demand: { value: Math.round(factor * 100) / 100, weight, reason } };
  db.run('UPDATE topics SET score = ?, score_breakdown_json = ?, demand_json = ?, label = ?, updated_at = ? WHERE id = ?', score, JSON.stringify(next), JSON.stringify({ ...demand, baseScore: base }), demand.available && demand.medianViews >= 100_000 ? 'trending' : 'editorial_recommendation', nowIso(), topicId);
  return score;
}
