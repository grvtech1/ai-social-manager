// YouTube Data API v3 + YouTube Analytics API v2 (official). Verified against Google docs
// on 2026-11-14: resumable upload protocol, Testing-mode 7-day refresh tokens,
// status.containsSyntheticMedia, Shorts ≤ 3 min vertical.
// Nov 2, 2026: unverified-project private lock removed (videos.insert no longer defaults to private).
// Nov 3, 2026: thumbnails.set now works for Shorts — call only after processingStatus=succeeded.
import fs from 'node:fs';
import { request, form, givenNumber, retryableStatus, madeSince } from './http.js';
import { getAccount, saveAccount } from './oauth.js';
import { IntegrationError, MissingRequirementError, AppError } from '../core/errors.js';
import { sleep } from '../core/util.js';

// Base URLs are overridable only so contract tests can point at a local mock server.
const ENV = process.env;
const AUTH_URL = ENV.ASM_TEST_GOOGLE_AUTH ?? 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = ENV.ASM_TEST_GOOGLE_TOKEN ?? 'https://oauth2.googleapis.com/token';
const REVOKE_URL = ENV.ASM_TEST_GOOGLE_REVOKE ?? 'https://oauth2.googleapis.com/revoke';
const API = ENV.ASM_TEST_YT_API ?? 'https://www.googleapis.com/youtube/v3';
const UPLOAD = ENV.ASM_TEST_YT_UPLOAD ?? 'https://www.googleapis.com/upload/youtube/v3/videos';
const ANALYTICS = ENV.ASM_TEST_YT_ANALYTICS ?? 'https://youtubeanalytics.googleapis.com/v2/reports';
const THUMBNAILS = ENV.ASM_TEST_YT_THUMBNAILS ?? 'https://www.googleapis.com/upload/youtube/v3/thumbnails/set';
const CHUNK = Number(ENV.ASM_TEST_YT_CHUNK ?? 8 * 1024 * 1024); // multiple of 256 KiB, as the protocol requires

export const YOUTUBE_SCOPES = {
  upload: 'https://www.googleapis.com/auth/youtube.upload',
  readonly: 'https://www.googleapis.com/auth/youtube.readonly',
  analytics: 'https://www.googleapis.com/auth/yt-analytics.readonly',
  comments: 'https://www.googleapis.com/auth/youtube.force-ssl',
};

/**
 * OAuth scopes based on what the current settings actually need.
 * Always: readonly + analytics (numbers refresh). Upload only when publishing is on.
 * force-ssl only when replies are enabled (reading comments works with youtube.readonly).
 */
export function requestedScopes(settings) {
  const s = [YOUTUBE_SCOPES.readonly, YOUTUBE_SCOPES.analytics];
  const mode = settings?.publishing?.mode ?? 'export_only';
  if (mode === 'publish_approved' || mode === 'auto') s.push(YOUTUBE_SCOPES.upload);
  if (settings?.community?.draftReplies) s.push(YOUTUBE_SCOPES.comments);
  return s;
}

async function clientCreds(secrets) {
  const id = await secrets.get('google_client_id');
  const secret = await secrets.get('google_client_secret');
  if (!id || !secret) throw new MissingRequirementError('Google OAuth client ID/secret are not set', 'Create a Desktop-app OAuth client in Google Cloud Console (docs/PUBLISHING.md), then paste both in Setup → Secrets.');
  return { id, secret };
}

export async function youtubeAuthUrl({ secrets, settings, redirectUri, state, challenge }) {
  const { id } = await clientCreds(secrets);
  const q = new URLSearchParams({ client_id: id, redirect_uri: redirectUri, response_type: 'code', scope: requestedScopes(settings).join(' '), access_type: 'offline', prompt: 'consent', code_challenge: challenge, code_challenge_method: 'S256', state });
  return `${AUTH_URL}?${q}`;
}

export async function youtubeExchangeCode({ db, secrets, code, verifier, redirectUri }) {
  const { id, secret } = await clientCreds(secrets);
  const r = await request(TOKEN_URL, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: form({ client_id: id, client_secret: secret, code, code_verifier: verifier, grant_type: 'authorization_code', redirect_uri: redirectUri }) });
  if (!r.ok || !r.json?.access_token) throw new IntegrationError(`Google token exchange failed (${r.json?.error ?? r.status})`, { hint: 'Check the client ID/secret and that the redirect URI is a loopback address.' });
  const tokens = { access_token: r.json.access_token, refresh_token: r.json.refresh_token, expires_at: Date.now() + (r.json.expires_in ?? 3600) * 1000, scope: r.json.scope, obtained_at: Date.now() };
  if (!tokens.refresh_token) throw new IntegrationError('Google did not return a refresh token', { hint: 'Remove the app at myaccount.google.com/permissions and connect again.' });
  await secrets.setJson('youtube_tokens', tokens);
  const channel = await channelInfo(tokens.access_token);
  return saveAccount(db, 'youtube', { status: 'connected', account_id: channel.id, account_name: channel.title, scopes: String(tokens.scope ?? '').split(' '), token_expires_at: new Date(tokens.expires_at).toISOString(), connected_at: new Date().toISOString(), last_error: null, details: { uploadsPlaylist: channel.uploads } });
}

async function channelInfo(accessToken) {
  const r = await request(`${API}/channels?part=snippet,contentDetails&mine=true`, { headers: { Authorization: `Bearer ${accessToken}` } });
  const ch = r.json?.items?.[0];
  if (!r.ok || !ch) throw new IntegrationError('Could not read the YouTube channel for this Google account', { hint: 'Make sure the account has a YouTube channel.' });
  return { id: ch.id, title: ch.snippet?.title, uploads: ch.contentDetails?.relatedPlaylists?.uploads };
}

/** Valid access token, refreshed when it expires within 2 minutes. */
export async function youtubeAccessToken({ db, secrets }) {
  const tokens = await secrets.getJson('youtube_tokens');
  if (!tokens?.refresh_token) throw new MissingRequirementError('YouTube is not connected', 'Connect YouTube in Publishing → Accounts.');
  if (tokens.expires_at - Date.now() > 120_000) return tokens.access_token;
  const { id, secret } = await clientCreds(secrets);
  const r = await request(TOKEN_URL, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: form({ client_id: id, client_secret: secret, refresh_token: tokens.refresh_token, grant_type: 'refresh_token' }) });
  if (r.json?.error === 'invalid_grant') {
    saveAccount(db, 'youtube', { status: 'expired', last_error: 'Refresh token expired or revoked' });
    throw new MissingRequirementError('YouTube access expired', 'Reconnect YouTube. If your Google OAuth app is in "Testing", Google expires refresh tokens after 7 days — publish the app (Production) to avoid this.');
  }
  if (!r.ok || !r.json?.access_token) throw new IntegrationError(`Google token refresh failed (HTTP ${r.status})`, { retryable: retryableStatus(r.status) });
  const next = { ...tokens, access_token: r.json.access_token, expires_at: Date.now() + (r.json.expires_in ?? 3600) * 1000 };
  await secrets.setJson('youtube_tokens', next);
  saveAccount(db, 'youtube', { status: 'connected', token_expires_at: new Date(next.expires_at).toISOString(), last_error: null });
  return next.access_token;
}

export async function youtubeDisconnect({ db, secrets }) {
  const tokens = await secrets.getJson('youtube_tokens');
  let revoked = false;
  if (tokens?.refresh_token) {
    const r = await request(REVOKE_URL, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: form({ token: tokens.refresh_token }) });
    revoked = r.ok;
  }
  secrets.remove('youtube_tokens');
  saveAccount(db, 'youtube', { status: 'disconnected', account_id: null, account_name: null, scopes: [], token_expires_at: null, last_error: revoked ? null : 'Local tokens deleted; revoke at myaccount.google.com/permissions if Google did not confirm' });
  return { revoked };
}

function apiError(r, what) {
  const reason = r.json?.error?.errors?.[0]?.reason ?? r.json?.error?.status ?? `HTTP ${r.status}`;
  const message = r.json?.error?.message ?? r.text?.slice(0, 200);
  // Jun 1, 2026: videos.insert and search.list each have their own quota bucket.
  const hints = {
    quotaExceeded: what.startsWith('upload')
      ? 'The upload limit for today is used up (uploads have their own daily limit). Try again tomorrow: it resets at midnight Pacific time.'
      : 'Daily API quota used up. Uploads resume tomorrow (Pacific time reset).',
    uploadLimitExceeded: 'The channel hit its daily upload limit.',
    forbidden: 'The account lacks permission for this action.',
    insufficientPermissions: 'Reconnect YouTube and grant the requested permissions.',
  };
  return new IntegrationError(`YouTube ${what} failed: ${reason}${message ? ` — ${message}` : ''}`.slice(0, 400), { retryable: retryableStatus(r.status), status: r.status, hint: hints[reason] ?? null });
}

// Hinglish speech is Hindi audio: until 15 Nov every Hinglish upload said 'en', so YouTube first tested the Shorts
// on English-speaking viewers.
export function youtubeLanguage(language) {
  return language === 'hi' || language === 'hinglish' ? 'hi' : 'en';
}

export function youtubeResource(pkg, settings, { publishAt = null } = {}) {
  const yt = pkg.platforms.youtube;
  const lang = youtubeLanguage(pkg.language);
  return {
    snippet: { title: yt.title, description: yt.description, tags: yt.tags, categoryId: settings.publishing.youtube.categoryId, defaultLanguage: lang, defaultAudioLanguage: lang },
    status: {
      privacyStatus: publishAt ? 'private' : settings.publishing.youtube.privacyStatus,
      ...(publishAt ? { publishAt } : {}),
      selfDeclaredMadeForKids: settings.publishing.youtube.selfDeclaredMadeForKids,
      containsSyntheticMedia: Boolean(yt.containsSyntheticMedia),
      embeddable: true,
    },
  };
}

/**
 * Where an upload session stands: { done, video } | { done: false, offset } | { expired }. Any other answer, or none,
 * throws: it says nothing about the upload.
 */
export async function queryOffset(uri, size, { timeoutMs } = {}) {
  const r = await request(uri, { method: 'PUT', headers: { 'Content-Range': `bytes */${size}`, 'Content-Length': '0' }, timeoutMs });
  if (r.status === 200 || r.status === 201) return { done: true, video: r.json };
  if (r.status === 308) {
    const range = r.headers.get('range');
    return { done: false, offset: range ? Number(range.split('-')[1]) + 1 : 0 };
  }
  if (r.status === 404 || r.status === 410) return { expired: true };
  throw apiError(r, 'upload status check');
}

/**
 * Resumable upload. `session` (persisted by the caller after every step) lets a crashed or
 * interrupted upload continue instead of creating a duplicate video.
 */
/**
 * His chosen cover as the video's thumbnail (thumbnails.set, covered by the youtube.upload scope). YouTube may refuse it
 * (for example while the video is still processing): callers treat a refusal as a note, never as a failed publish.
 */
export async function youtubeSetThumbnail({ accessToken, videoId, file }) {
  const body = fs.readFileSync(file);
  const r = await request(`${THUMBNAILS}?${new URLSearchParams({ videoId, uploadType: 'media' })}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': /\.png$/i.test(file) ? 'image/png' : 'image/jpeg', 'Content-Length': String(body.length) },
    body,
  });
  if (!r.ok) throw apiError(r, 'thumbnail');
  return true;
}

export async function youtubeUpload({ accessToken, filePath, resource, session = {}, notifySubscribers = true, onSession, onProgress, shouldAbort }) {
  const size = fs.statSync(filePath).size;
  let uri = session.uri;
  if (!uri) {
    const q = new URLSearchParams({ uploadType: 'resumable', part: 'snippet,status', notifySubscribers: String(notifySubscribers) });
    const r = await request(`${UPLOAD}?${q}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': 'video/mp4', 'X-Upload-Content-Length': String(size) },
      body: JSON.stringify(resource),
    });
    if (!r.ok || !r.headers.get('location')) throw apiError(r, 'upload initiation');
    uri = r.headers.get('location');
    await onSession({ uri, size, startedAt: new Date().toISOString() });
  }
  let offset = 0;
  const status = await queryOffset(uri, size);
  if (status.done) return status.video;
  // An expired session may or may not have finished: never start a second upload blindly —
  // mark it uncertain so reconciliation searches the channel first.
  if (status.expired) throw new IntegrationError('The upload session expired', { details: { sessionExpired: true, uncertain: true } });
  offset = status.offset;

  const fd = fs.openSync(filePath, 'r');
  try {
    let failures = 0;
    while (offset < size) {
      if (shouldAbort?.()) throw new AppError('publishing_stopped', 'Publishing was stopped (emergency stop or pause); the upload can resume later', { retryable: false });
      const len = Math.min(CHUNK, size - offset);
      const buf = Buffer.alloc(len);
      fs.readSync(fd, buf, 0, len, offset);
      let r;
      try {
        r = await request(uri, { method: 'PUT', headers: { 'Content-Length': String(len), 'Content-Range': `bytes ${offset}-${offset + len - 1}/${size}`, 'Content-Type': 'video/mp4' }, body: buf, timeoutMs: 10 * 60_000 });
      } catch (err) {
        if (++failures > 5) throw err;
        await sleep(Math.min(60_000, 2000 * 2 ** failures));
        const s = await queryOffset(uri, size);
        if (s.done) return s.video;
        if (s.expired) throw new IntegrationError('The upload session expired', { details: { sessionExpired: true, uncertain: true } });
        offset = s.offset;
        continue;
      }
      if (r.status === 200 || r.status === 201) {
        onProgress?.(size, size);
        return r.json;
      }
      if (r.status === 308) {
        const range = r.headers.get('range');
        offset = range ? Number(range.split('-')[1]) + 1 : offset;
        failures = 0;
        onProgress?.(offset, size);
        continue;
      }
      if (retryableStatus(r.status) && ++failures <= 5) {
        await sleep(Math.min(60_000, 2000 * 2 ** failures));
        const s = await queryOffset(uri, size);
        if (s.done) return s.video;
        offset = s.offset ?? offset;
        continue;
      }
      throw apiError(r, 'upload');
    }
    const final = await queryOffset(uri, size);
    if (final.done) return final.video;
    throw new IntegrationError('Upload finished sending but YouTube did not confirm the video', { retryable: true, details: { uncertain: true } });
  } finally {
    fs.closeSync(fd);
  }
}

export async function youtubeVideoStatus({ accessToken, videoId }) {
  const r = await request(`${API}/videos?part=status,processingDetails,snippet&id=${encodeURIComponent(videoId)}`, { headers: { Authorization: `Bearer ${accessToken}` } });
  if (!r.ok) throw apiError(r, 'status check');
  const v = r.json?.items?.[0];
  if (!v) return { exists: false };
  return {
    exists: true,
    uploadStatus: v.status?.uploadStatus,
    privacyStatus: v.status?.privacyStatus,
    publishAt: v.status?.publishAt ?? null,
    failureReason: v.status?.failureReason ?? null,
    rejectionReason: v.status?.rejectionReason ?? null,
    processingStatus: v.processingDetails?.processingStatus ?? null,
    title: v.snippet?.title,
    publishedAt: v.snippet?.publishedAt,
  };
}

/**
 * The upload this publish made (to reconcile after a crash), found by its exact title in the channel's uploads: made at
 * or after `sinceIso` (when its publishing began) and not one of `exclude` (already another video's).
 */
export async function youtubeFindRecentUpload({ db, accessToken, title, sinceIso = null, exclude = new Set() }) {
  const account = getAccount(db, 'youtube');
  const playlist = account.details?.uploadsPlaylist;
  if (!playlist) return null;
  const r = await request(`${API}/playlistItems?part=snippet,contentDetails&maxResults=25&playlistId=${encodeURIComponent(playlist)}`, { headers: { Authorization: `Bearer ${accessToken}` } });
  if (!r.ok) throw apiError(r, 'upload lookup');
  const made = madeSince(sinceIso);
  const hit = (r.json?.items ?? []).find((i) => i.snippet?.title === title && !exclude.has(String(i.contentDetails?.videoId)) && made(i.snippet?.publishedAt));
  return hit ? { videoId: hit.contentDetails?.videoId, publishedAt: hit.snippet?.publishedAt } : null;
}

export const YT_METRICS = ['views', 'engagedViews', 'estimatedMinutesWatched', 'averageViewDuration', 'averageViewPercentage', 'likes', 'comments', 'shares', 'subscribersGained', 'subscribersLost'];

export async function youtubeVideoMetrics({ accessToken, videoId, startDate, endDate }) {
  const q = new URLSearchParams({ ids: 'channel==MINE', startDate, endDate, metrics: YT_METRICS.join(','), filters: `video==${videoId}` });
  const r = await request(`${ANALYTICS}?${q}`, { headers: { Authorization: `Bearer ${accessToken}` } });
  if (!r.ok) throw apiError(r, 'analytics');
  const headers = (r.json?.columnHeaders ?? []).map((h) => h.name);
  const row = r.json?.rows?.[0];
  return row ? Object.fromEntries(headers.map((h, i) => [h, givenNumber(row[i])]).filter(([, n]) => n !== null)) : {};
}

export async function youtubeRetention({ accessToken, videoId, startDate, endDate }) {
  const q = new URLSearchParams({ ids: 'channel==MINE', startDate, endDate, dimensions: 'elapsedVideoTimeRatio', metrics: 'audienceWatchRatio,relativeRetentionPerformance', filters: `video==${videoId}` });
  const r = await request(`${ANALYTICS}?${q}`, { headers: { Authorization: `Bearer ${accessToken}` } });
  if (!r.ok) throw apiError(r, 'retention report');
  return (r.json?.rows ?? []).map(([ratio, watch, relative]) => ({ ratio: Number(ratio), audienceWatchRatio: Number(watch), relativeRetentionPerformance: Number(relative) }));
}

export async function youtubeComments({ accessToken, videoId }) {
  const r = await request(`${API}/commentThreads?part=snippet&maxResults=50&order=time&textFormat=plainText&videoId=${encodeURIComponent(videoId)}`, { headers: { Authorization: `Bearer ${accessToken}` } });
  if (!r.ok) throw apiError(r, 'comment fetch');
  return (r.json?.items ?? []).map((t) => {
    const s = t.snippet?.topLevelComment?.snippet ?? {};
    return { remoteId: t.snippet?.topLevelComment?.id ?? t.id, author: s.authorDisplayName, text: s.textDisplay ?? s.textOriginal ?? '', publishedAt: s.publishedAt };
  });
}

export async function youtubeReply({ accessToken, parentId, text }) {
  const r = await request(`${API}/comments?part=snippet`, { method: 'POST', headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ snippet: { parentId, textOriginal: text } }) });
  if (!r.ok) throw apiError(r, 'reply');
  return r.json?.id;
}

// ─── Analytics: playback location split ─────────────────────────────────────
// insightPlaybackLocationType dimension — documented values (Nov 6 2026 revision):
//   SHORTS_FEED   views from the YouTube Shorts feed (new Nov 6 2026)
//   SEARCH        views on the YouTube search results page
//   WATCH         views on the YouTube watch page (suggested / end-screen)
//   BROWSE        views from YouTube home / subscription feed
//   EMBEDDED      views from embedded players on external sites
//   NOTIFICATION  views from push notifications
//   PROMOTED      views from paid promotions
//   DIRECT        views from direct URL entry / unknown
//   YT_OTHER, NO_LINK_EMBEDDED, NO_LINK_OTHER, IMMERSIVE_LIVE_FEED (also Nov 6 2026)
// Source: https://developers.google.com/youtube/analytics/revision_history (6 Nov 2026)
//         https://developers.google.com/youtube/analytics/dimensions#insightPlaybackLocationType
//
// Returns { LOCATION: views, ... } or null when the API has no rows yet (data lags by ≥ 1 day).
export async function youtubePlaybackLocationSplit({ accessToken, videoId, startDate, endDate }) {
  const q = new URLSearchParams({
    ids: 'channel==MINE',
    startDate,
    endDate,
    dimensions: 'insightPlaybackLocationType',
    metrics: 'views',
    filters: `video==${videoId}`,
  });
  const r = await request(`${ANALYTICS}?${q}`, { headers: { Authorization: `Bearer ${accessToken}` } });
  if (!r.ok) throw apiError(r, 'playback location split');
  const rows = r.json?.rows ?? [];
  const headers = (r.json?.columnHeaders ?? []).map((h) => h.name);
  if (!rows.length) return null;
  const locIdx = headers.indexOf('insightPlaybackLocationType');
  const viewsIdx = headers.indexOf('views');
  if (locIdx < 0 || viewsIdx < 0) return null;
  const out = {};
  for (const row of rows) out[String(row[locIdx])] = Number(row[viewsIdx]);
  return out;
}
