// Instagram API with Instagram Login (graph.instagram.com). Verified against Meta docs on
// 2026-10-01: Business/Creator account (no Facebook Page), Graph v26.0, REELS containers with
// upload_type=resumable via rupload.facebook.com (no public URL needed), is_ai_generated,
// 100 API posts / 24h, containers expire after 24h, no native scheduling for Reels.
import fs from 'node:fs';
import { request, form, givenNumber, retryableStatus, madeSince } from './http.js';
import { saveAccount } from './oauth.js';
import { AppError, IntegrationError, MissingRequirementError } from '../core/errors.js';
import { sleep } from '../core/util.js';
import { metaInEnglish, refusesTrialReels, VIDEO_CHECKS_HINT, withMetaRaw } from './meta-errors.js';
import { metaFields, withMetaDetails } from './meta-details.js';

// Base URLs are overridable only so contract tests can point at a local mock server.
const AUTHORIZE = process.env.ASM_TEST_IG_AUTHORIZE ?? 'https://www.instagram.com/oauth/authorize';
const SHORT_TOKEN = process.env.ASM_TEST_IG_TOKEN ?? 'https://api.instagram.com/oauth/access_token';
const GRAPH = process.env.ASM_TEST_IG_GRAPH ?? 'https://graph.instagram.com';
export const IG_GRAPH = GRAPH; // the live token check (instagram-check.js) asks the same address
const RUPLOAD = process.env.ASM_TEST_IG_RUPLOAD ?? 'https://rupload.facebook.com/ig-api-upload';
const POLL_MS = Number(process.env.ASM_TEST_IG_POLL_MS ?? 20_000);

/**
 * The scopes actually requested during OAuth connect, based on the current settings.
 * Always: basic + insights. Publishing scopes only when the mode allows it.
 * Comment management only when comment features are on.
 */
export function instagramScopes(settings) {
  const scopes = ['instagram_business_basic', 'instagram_business_manage_insights'];
  const mode = settings?.publishing?.mode ?? 'export_only';
  if (mode === 'publish_approved' || mode === 'auto') scopes.push('instagram_business_content_publish');
  const c = settings?.community ?? {};
  if (c.fetchComments || c.draftReplies || c.keywordDm?.enabled) scopes.push('instagram_business_manage_comments');
  return scopes;
}
export const IG_METRICS = ['views', 'reach', 'saved', 'shares', 'likes', 'comments', 'total_interactions', 'ig_reels_avg_watch_time', 'ig_reels_video_view_total_time', 'follows', 'profile_visits', 'reels_skip_rate'];

// Graph API codes that mean "too many calls, wait" (application, user, page and custom rate limits).
const WAIT_CODES = Object.freeze([4, 17, 32, 613]);

/** `api`: which door was asked; on the direct way (a route) the token that is refused is the Facebook Page's. */
function graphError(r, what, api = null) {
  const e = r.json?.error ?? {};
  const code = e.code;
  if (code === 190 && api?.route) return withMetaDetails(new MissingRequirementError('The Facebook Page token Instagram is reached with is invalid or expired', 'Reconnect the Facebook Page in Publishing → Accounts.'), e);
  if (code === 190) return withMetaDetails(new MissingRequirementError('Instagram access token is invalid or expired', 'Reconnect Instagram in Publishing → Accounts.'), e);
  if (WAIT_CODES.includes(code) || e.is_transient) {
    // Instagram's own code and words, so a repeat can be told apart (a rate limit or a passing problem on its side).
    const why = WAIT_CODES.includes(code) ? 'rate limit' : 'a temporary problem';
    const english = metaInEnglish({ message: String(e.message ?? '') });
    const said = english.text ? `: ${english.text.slice(0, 160)}` : '';
    return withMetaDetails(withMetaRaw(new IntegrationError(`Instagram asked to wait (${why}, code ${code ?? 'none'}${said}) during ${what}`, { retryable: true, status: 429, hint: 'Press Publish again in a few minutes: it goes on from where it stopped.' }), english.raw), e);
  }
  // Meta's words in English (they come in the account's language); the original ones go to the log (err.metaRaw, never in details).
  const english = metaInEnglish({ message: `${e.error_user_title ? `${e.error_user_title}: ` : ''}${e.error_user_msg ?? e.message ?? `HTTP ${r.status}`}`, subcode: e.error_subcode });
  const message = english.text;
  // Some accounts take a Reel only from a public link, never as an upload (his, 17 Oct): the publish step then
  // sends the video through the temporary link (publisher.js instagramWithVideoLink).
  const needsVideoUrl = /video_url is required/i.test(message);
  // Plain-English hints for new error messages added in the Instagram changelog (28 Sep 2026).
  const captionTooLong = /too long/i.test(message) && /caption/i.test(message);
  const tooManyHashtags = /too many hashtags/i.test(message);
  const hint = captionTooLong ? 'The caption is too long for Instagram: shorten it in the script editor.'
    : tooManyHashtags ? 'Too many hashtags in the caption: use fewer hashtags.'
    : english.hint;
  // Meta's code and subcode end the message (inside the 400 characters), so the next failure says which one it was.
  const meta = code === undefined ? '' : ` (Meta code ${code}${e.error_subcode ? `/${e.error_subcode}` : ''})`;
  // Include the raw Graph API error code in details so callers can detect permission errors (10, 200).
  return withMetaRaw(new IntegrationError(`${`Instagram ${what} failed: ${message}`.slice(0, 400 - meta.length)}${meta}`, { retryable: retryableStatus(r.status), status: r.status, hint, details: { ...(needsVideoUrl ? { needsVideoUrl: true } : {}), ...metaFields(e) } }), english.raw);
}

/**
 * A Trial Reel Instagram would not make because the account has no Trial Reels yet says so, with Instagram's own words
 * and the way out, and is not tried again by itself: publishing it as a normal Reel is his choice. Every other error
 * (a caption that is too long, waiting, a token, "send a link") stays as it is: it says nothing about the account.
 */
function trialRefusal(err, trial) {
  if (!trial || err.retryable || !refusesTrialReels(err.message)) return err;
  return new IntegrationError(`Instagram did not take this video as a Trial Reel: ${err.message}`.slice(0, 400), {
    retryable: false, status: err.status,
    details: { ...err.details, trialRefused: true, trialReelIneligibleReason: err.message.slice(0, 200) },
    hint: 'If your account has no Trial Reels yet, publish it again as a normal Reel (Publish → Instagram: normal Reel).',
  });
}

/** Exported for unit testing only. */
export const _trialRefusalForTest = trialRefusal;

async function appCreds(secrets) {
  const id = await secrets.get('meta_app_id');
  const secret = await secrets.get('meta_app_secret');
  if (!id || !secret) throw new MissingRequirementError('Instagram app ID/secret are not set', 'Create a Meta app with "Instagram API with Instagram Login" (docs/PUBLISHING.md), then paste both in Setup → Secrets.');
  return { id, secret };
}

// settings is optional for backward compatibility with callers not yet updated.
export async function instagramAuthUrl({ secrets, redirectUri, state, settings = null }) {
  const { id } = await appCreds(secrets);
  const scopes = instagramScopes(settings ?? {}); // no settings = the read-only set, never the full list
  const q = new URLSearchParams({ client_id: id, redirect_uri: redirectUri, response_type: 'code', scope: scopes.join(','), state, enable_fb_login: '0', force_authentication: '1' });
  return `${AUTHORIZE}?${q}`;
}

async function finishConnect({ db, secrets, settings, token, expiresIn, source }) {
  const v = settings.publishing.instagram.graphVersion;
  const me = await request(`${GRAPH}/${v}/me?fields=user_id,username,account_type&access_token=${encodeURIComponent(token)}`);
  if (!me.ok || !me.json?.user_id) throw graphError(me, 'account check');
  if (!['BUSINESS', 'MEDIA_CREATOR', 'CREATOR'].includes(String(me.json.account_type ?? '').toUpperCase())) {
    throw new MissingRequirementError(`This Instagram account is "${me.json.account_type}"`, 'Switch it to a Professional (Business or Creator) account in the Instagram app, then reconnect.');
  }
  const expiresAt = Date.now() + (expiresIn ?? 60 * 86400) * 1000;
  await secrets.setJson('instagram_tokens', { access_token: token, user_id: me.json.user_id, expires_at: expiresAt, obtained_at: Date.now(), source });
  return saveAccount(db, 'instagram', { status: 'connected', account_id: String(me.json.user_id), account_name: me.json.username, scopes: instagramScopes(settings), token_expires_at: new Date(expiresAt).toISOString(), connected_at: new Date().toISOString(), last_error: null, details: { accountType: me.json.account_type, source } });
}

export async function instagramExchangeCode({ db, secrets, settings, code, redirectUri }) {
  const { id, secret } = await appCreds(secrets);
  const short = await request(SHORT_TOKEN, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: form({ client_id: id, client_secret: secret, grant_type: 'authorization_code', redirect_uri: redirectUri, code: String(code).replace(/#_$/, '') }) });
  const shortToken = short.json?.access_token ?? short.json?.data?.[0]?.access_token;
  if (!short.ok || !shortToken) throw graphError(short, 'code exchange');
  const long = await request(`${GRAPH}/access_token?grant_type=ig_exchange_token&client_secret=${encodeURIComponent(secret)}&access_token=${encodeURIComponent(shortToken)}`);
  if (!long.ok || !long.json?.access_token) throw graphError(long, 'long-lived token exchange');
  return finishConnect({ db, secrets, settings, token: long.json.access_token, expiresIn: long.json.expires_in, source: 'oauth' });
}

/** For tokens generated in the Meta App Dashboard (pasted into the local form, never chat). */
export async function instagramConnectWithToken({ db, secrets, settings, token }) {
  if (!/^[A-Za-z0-9_-]{40,}$/.test(String(token ?? '').trim())) throw new MissingRequirementError('That does not look like an Instagram access token', 'Copy the long-lived token from the Meta App Dashboard → Instagram → API setup.');
  return finishConnect({ db, secrets, settings, token: token.trim(), expiresIn: 60 * 86400, source: 'dashboard_token' });
}

export async function instagramToken({ db, secrets }) {
  const t = await secrets.getJson('instagram_tokens');
  if (!t?.access_token) throw new MissingRequirementError('Instagram is not connected', 'Connect Instagram in Publishing → Accounts.');
  if (t.expires_at < Date.now()) {
    saveAccount(db, 'instagram', { status: 'expired', last_error: 'Long-lived token expired' });
    throw new MissingRequirementError('Instagram access expired', 'Reconnect Instagram. Tokens last 60 days and are refreshed automatically while the app runs.');
  }
  return t;
}

/** Refresh a long-lived token (allowed once it is ≥ 24 h old). Run daily by the scheduler. */
export async function instagramRefresh({ db, secrets }) {
  const t = await secrets.getJson('instagram_tokens');
  if (!t?.access_token) return { skipped: 'not connected' };
  if (Date.now() - (t.obtained_at ?? 0) < 24 * 3600_000) return { skipped: 'token younger than 24h' };
  if (t.expires_at - Date.now() > 20 * 86400_000) return { skipped: 'more than 20 days left' };
  const r = await request(`${GRAPH}/refresh_access_token?grant_type=ig_refresh_token&access_token=${encodeURIComponent(t.access_token)}`);
  if (!r.ok || !r.json?.access_token) throw graphError(r, 'token refresh');
  const next = { ...t, access_token: r.json.access_token, expires_at: Date.now() + (r.json.expires_in ?? 60 * 86400) * 1000, obtained_at: Date.now() };
  await secrets.setJson('instagram_tokens', next);
  saveAccount(db, 'instagram', { status: 'connected', token_expires_at: new Date(next.expires_at).toISOString(), last_error: null });
  return { refreshed: true };
}

export async function instagramDisconnect({ db, secrets }) {
  secrets.remove('instagram_tokens');
  saveAccount(db, 'instagram', { status: 'disconnected', account_id: null, account_name: null, scopes: [], token_expires_at: null, last_error: 'Local token deleted. To revoke app access fully: Instagram → Settings → Website permissions → Apps and websites.' });
  return { revoked: false };
}

/** Which door a call uses: Instagram Login by default; the direct way (instagram-direct.js) names graph.facebook.com instead. */
const INSTAGRAM_LOGIN = Object.freeze({ graph: GRAPH });

export async function instagramContainerStatus({ token, version, containerId, api = INSTAGRAM_LOGIN }) {
  const r = await request(`${api.graph}/${version}/${containerId}?fields=status_code,status&access_token=${encodeURIComponent(token)}`);
  if (!r.ok) throw graphError(r, 'container status', api);
  return { code: r.json?.status_code, detail: r.json?.status };
}

export async function instagramPublishingQuota({ token, version, userId, api = INSTAGRAM_LOGIN }) {
  const r = await request(`${api.graph}/${version}/${userId}/content_publishing_limit?fields=quota_usage,config&access_token=${encodeURIComponent(token)}`);
  if (!r.ok) return null;
  const d = r.json?.data?.[0];
  return d ? { used: d.quota_usage, total: d.config?.quota_total } : null;
}

export async function instagramMedia({ token, version, mediaId, api = INSTAGRAM_LOGIN }) {
  const r = await request(`${api.graph}/${version}/${mediaId}?fields=id,permalink,shortcode,timestamp,caption&access_token=${encodeURIComponent(token)}`);
  if (!r.ok) throw graphError(r, 'media lookup', api);
  return r.json;
}

/** The code in a post's link: the same on both hosts, unlike its id. null when there is none. */
export const shortcodeOf = (media) => media.shortcode ?? String(media.permalink ?? '').match(/\/(?:reel|p|tv)\/([A-Za-z0-9_-]+)/)?.[1] ?? null;

/** Map a post's shortcode (from its URL) to the media ID the insights API needs. */
/** Your recent media ({ id, shortcode, permalink }), newest first: up to maxPages × 50 posts. */
export async function instagramRecentMedia({ token, version, userId, maxPages = 4 }) {
  const media = [];
  let after = null;
  for (let page = 0; page < maxPages; page += 1) {
    const r = await request(`${GRAPH}/${version}/${userId}/media?fields=id,shortcode,permalink&limit=50${after ? `&after=${encodeURIComponent(after)}` : ''}&access_token=${encodeURIComponent(token)}`);
    if (!r.ok) throw graphError(r, 'media list');
    media.push(...(r.json?.data ?? []));
    after = r.json?.paging?.cursors?.after;
    if (!after || !r.json?.paging?.next) break;
  }
  return media;
}

export async function instagramResolveShortcode({ token, version, userId, shortcode, maxPages = 4 }) {
  let after = null;
  for (let page = 0; page < maxPages; page += 1) {
    const r = await request(`${GRAPH}/${version}/${userId}/media?fields=id,shortcode,permalink&limit=50${after ? `&after=${encodeURIComponent(after)}` : ''}&access_token=${encodeURIComponent(token)}`);
    if (!r.ok) throw graphError(r, 'media list');
    const hit = (r.json?.data ?? []).find((m) => m.shortcode === shortcode || String(m.permalink ?? '').includes(`/${shortcode}/`));
    if (hit) return hit.id;
    after = r.json?.paging?.cursors?.after;
    if (!after || !r.json?.paging?.next) break;
  }
  return null;
}

/**
 * The post this publish made, found by its caption: made at or after `sinceIso` (when its publishing began) and not
 * one of `exclude` (already another video's: its id, or its shortcode, as the same Reel has another id on the other host).
 * An older post with the same caption is never taken for it.
 */
export async function instagramFindRecent({ token, version, userId, caption, sinceIso = null, exclude = new Set(), api = INSTAGRAM_LOGIN }) {
  const r = await request(`${api.graph}/${version}/${userId}/media?fields=id,caption,permalink,timestamp&limit=15&access_token=${encodeURIComponent(token)}`);
  // An answer without the list is a search that failed, never "the post is not there".
  if (!r.ok || !Array.isArray(r.json?.data)) throw graphError(r, 'recent media lookup', api);
  const norm = (s) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, 120);
  const made = madeSince(sinceIso);
  return r.json.data.find((m) => !exclude.has(String(m.id)) && !exclude.has(shortcodeOf(m)) && made(m.timestamp) && norm(m.caption) === norm(caption)) ?? null;
}

/**
 * Instagram's changelog (Sep 28 2026, "Non-blocking issues in the content publish response"): a publish can succeed while
 * part of it is dropped, most often the caption failing an integrity check; media_publish then returns config_issue
 * (CAPTION_NOT_ATTACHED or USER_TAGGING_FAILURE). Kept with the saved steps and returned, so he is told.
 */
const issueOf = (json) => (json?.config_issue ? { configIssue: String(json.config_issue).replace(/[^A-Z0-9_]/gi, '').slice(0, 60) } : {});

/** What he reads when Instagram reports a config_issue (simple English, what to do); null when there is none. */
export function configIssueNote(code) {
  const c = String(code ?? '').replace(/[^A-Z0-9_]/gi, '').slice(0, 60);
  if (!c) return null;
  if (c === 'CAPTION_NOT_ATTACHED') return 'Instagram published this without its caption (the caption failed an Instagram check). Add the caption in the Instagram app: without it the comment-to-DM keyword is not seen.';
  if (c === 'USER_TAGGING_FAILURE') return 'Instagram published this without its user tags. Add the tags in the Instagram app.';
  return `Instagram published this but reported "${c}". Check the post in the Instagram app.`;
}

/**
 * The Reel is live but cannot be named (`cause`: the search for it failed). "uncertain" sends the post to the
 * publisher's platform check, which ends in the owner's manual check: media_publish is never sent for it again.
 */
const publishedNotFound = (cause = null) => new IntegrationError(
  `Instagram says this Reel is already published, but ${cause ? `the search for it failed (${cause.message})` : 'the app has not found it yet'}. Nothing more is sent.`.slice(0, 400),
  { details: { uncertain: true, alreadyPublished: true } },
);

const UPLOAD_TRIES = 4;

/** How many bytes of a direct upload Meta already has (video_status of the container); 0 when it does not say. Only its "complete" means all. */
async function bytesArrived({ token, version, containerId, size, api }) {
  const r = await request(`${api.graph}/${version}/${containerId}?fields=id,status,status_code,video_status&access_token=${encodeURIComponent(token)}`);
  const phase = r.json?.video_status?.uploading_phase;
  if (phase?.status === 'complete') return size;
  const bytes = Number(phase?.bytes_transferred);
  return Number.isInteger(bytes) && bytes > 0 && bytes < size ? bytes : 0;
}

async function sendBytes({ uri, token, filePath, size, offset, api }) {
  const r = await request(uri, {
    method: 'POST',
    headers: { Authorization: `OAuth ${token}`, offset: String(offset), file_size: String(size), 'Content-Type': 'application/octet-stream', 'Content-Length': String(size - offset) },
    body: fs.createReadStream(filePath, { start: offset }),
    timeoutMs: 15 * 60_000,
  });
  // The upload host says why in debug_info, not in error.
  if (!r.ok || r.json?.success === false) throw graphError(r.json?.error ? r : { ...r, json: { error: { message: r.json?.debug_info?.message } } }, 'video upload', api);
}

/**
 * The file itself. The direct way goes on from the byte Meta has (after a dropped connection, or a run that stopped
 * half-way), a few times; without it the file is sent once from the start.
 */
async function uploadVideo({ token, version, saved, filePath, api, shouldAbort }) {
  const size = fs.statSync(filePath).size;
  const send = (offset) => sendBytes({ uri: saved.uploadUri, token, filePath, size, offset, api });
  if (!api.route) return send(0);
  const arrived = () => bytesArrived({ token, version, containerId: saved.containerId, size, api });
  for (let attempt = 1; ; attempt += 1) {
    try {
      const offset = attempt > 1 || saved.resumed ? await arrived() : 0;
      if (offset < size) await send(offset);
      return undefined;
    } catch (err) {
      if (!err.retryable || attempt >= UPLOAD_TRIES) throw err;
      if (shouldAbort?.()) throw new AppError('publishing_stopped', 'Publishing was stopped during the upload; it can resume later');
      await sleep(POLL_MS);
    }
  }
}

/**
 * Publish a Reel step by step. `state` is persisted by the caller after each step so a crash
 * resumes (never a second container or a second publish). `api` with a `route` (the direct way) keeps that route in the
 * state, so a restart asks the same host, and `sendingAt`: "it may be live", saved just before media_publish and taken
 * back only after a clear no or when nothing left this PC.
 */
export async function instagramPublish({ token, userId, version, filePath, meta, settings, state = {}, onState, shouldAbort, publicUrl = null, coverUrl = null, api = INSTAGRAM_LOGIN }) {
  const qs = (p) => form({ ...p, access_token: token });
  let s = { ...state };
  if (!s.containerId) {
    const params = {
      media_type: 'REELS',
      caption: meta.caption,
      // A Trial Reel goes to non-followers first (Meta's trial_params): it is not shared to his feed.
      ...(meta.trial ? { trial_params: JSON.stringify({ graduation_strategy: meta.trial }) }
        : api.route ? {}                                     // not in the direct way's list; sharing to the feed is its default
          : { share_to_feed: settings.publishing.instagram.shareToFeed }),
      thumb_offset: settings.publishing.instagram.thumbOffsetMs,
      // His chosen cover (a public link through his tunnel); without one Instagram uses the frame at thumb_offset.
      cover_url: coverUrl ?? undefined,
      is_ai_generated: meta.isAiGenerated ? 'true' : undefined,
      ...(publicUrl ? { video_url: publicUrl } : { upload_type: 'resumable' }),
    };
    const r = await request(`${api.graph}/${version}/${userId}/media`, { method: 'POST', body: qs(params) });
    if (!r.ok || !r.json?.id) throw trialRefusal(graphError(r, 'container creation', api), meta.trial);
    s = { ...s, containerId: r.json.id, uploadUri: r.json.uri ?? `${RUPLOAD}/${version}/${r.json.id}`, createdAt: new Date().toISOString(), uploaded: Boolean(publicUrl), ...(api.route ? { route: api.route } : {}) };
    await onState(s);
  }
  if (!publicUrl && !s.uploaded) {
    if (shouldAbort?.()) throw new AppError('publishing_stopped', 'Publishing was stopped before the upload');
    await uploadVideo({ token, version, saved: { ...s, resumed: Boolean(state.containerId) }, filePath, api, shouldAbort });
    s = { ...s, uploaded: true };
    await onState(s);
  }
  if (!s.mediaId) {
    const deadline = Date.now() + 10 * 60_000;
    for (;;) {
      const st = await instagramContainerStatus({ token, version, containerId: s.containerId, api });
      if (st.code === 'FINISHED') break;
      if (st.code === 'PUBLISHED') {
        // A state saved without createdAt (an older run): the last two hours, never yesterday's post.
        const found = await instagramFindRecent({ token, version, userId, api, caption: meta.caption, sinceIso: s.createdAt ?? new Date(Date.now() - 2 * 3600_000).toISOString() })
          .catch((err) => { throw publishedNotFound(err); });
        if (!found) throw publishedNotFound();
        s = { ...s, mediaId: found.id };
        await onState(s);
        break;
      }
      if (st.code === 'ERROR') throw new IntegrationError(`Instagram could not process the video: ${st.detail ?? 'unknown error'}`, { hint: VIDEO_CHECKS_HINT, details: { containerFailed: true, containerStatus: st.code, containerDetail: st.detail ?? null, uploadMethod: publicUrl ? 'link' : 'resumable' } });
      if (st.code === 'EXPIRED') throw new IntegrationError('The Instagram container expired (24 h) before publishing', { details: { containerFailed: true, containerStatus: st.code, uploadMethod: publicUrl ? 'link' : 'resumable' } });
      if (Date.now() > deadline) throw new IntegrationError('Instagram is still processing the video after 10 minutes', { retryable: true, details: { stillProcessing: true } });
      if (shouldAbort?.()) throw new AppError('publishing_stopped', 'Publishing was stopped while Instagram processed the video; it can resume later');
      await sleep(POLL_MS);
    }
  }
  if (!s.mediaId) {
    const quota = await instagramPublishingQuota({ token, version, userId, api });
    if (quota && quota.total && quota.used >= quota.total) throw new IntegrationError(`Instagram publishing limit reached (${quota.used}/${quota.total} in 24 h)`, { retryable: true });
    if (shouldAbort?.()) throw new AppError('publishing_stopped', 'Publishing was stopped just before the final publish step');
    const before = s;
    const takeBack = async () => { if (api.route) await onState(before); };
    if (api.route) {
      s = { ...s, sendingAt: s.sendingAt ?? new Date().toISOString() };
      await onState(s);
    }
    const r = await request(`${api.graph}/${version}/${userId}/media_publish`, { method: 'POST', body: qs({ creation_id: s.containerId }) }).catch(async (err) => {
      if (err.details?.notSent) await takeBack();
      throw err;
    });
    if (!r.ok || !r.json?.id) {
      if (isClearNo(r)) await takeBack();
      throw graphError(r, 'publish', api);
    }
    s = { ...s, mediaId: r.json.id, ...issueOf(r.json) };
    await onState(s);
  }
  const media = await instagramMedia({ token, version, mediaId: s.mediaId, api });
  return { mediaId: s.mediaId, permalink: media.permalink, shortcode: media.shortcode ?? null, timestamp: media.timestamp, state: s, configIssue: s.configIssue ?? null };
}

/** Wait until a container is ready to use (images are usually ready at once). */
async function waitContainer({ token, version, containerId, what, shouldAbort }) {
  const deadline = Date.now() + 5 * 60_000;
  for (;;) {
    const st = await instagramContainerStatus({ token, version, containerId });
    if (st.code === 'FINISHED' || st.code === 'PUBLISHED') return st.code;
    if (st.code === 'ERROR') throw new IntegrationError(`Instagram could not take ${what}: ${st.detail ?? 'unknown error'}`, { details: { containerFailed: true } });
    if (st.code === 'EXPIRED') throw new IntegrationError(`The Instagram container for ${what} expired (24 h) before publishing`, { details: { containerFailed: true, containerExpired: true } });
    if (Date.now() > deadline) throw new IntegrationError(`Instagram is still processing ${what} after 5 minutes`, { retryable: true, details: { stillProcessing: true } });
    if (shouldAbort?.()) throw new AppError('publishing_stopped', 'Publishing was stopped while Instagram processed the pictures; it can resume later');
    await sleep(POLL_MS);
  }
}

// Meta's "It takes too long to download the media" (error code -2, subcode 2207003): Meta could not fetch the picture
// from our temporary link in time. Classified by code and subcode, never by the message (it comes back in the account's
// language). https://developers.facebook.com/docs/instagram-platform/instagram-graph-api/reference/error-codes
const MEDIA_TIMEOUT = Object.freeze({ code: -2, subcode: 2207003 });
const ITEM_RETRY_WAITS_MS = Object.freeze([15_000, 30_000]);
const isMediaTimeout = (r) => !r.ok && r.json?.error?.code === MEDIA_TIMEOUT.code && r.json?.error?.error_subcode === MEDIA_TIMEOUT.subcode;

// The other answers about a picture Instagram did not get from its address: 9004 / 2207052 (could not be fetched), 2207020
// (gone), 2207004 and 2207005 (its size or type). Same page as above.
const PICTURE_SUBCODES = Object.freeze([MEDIA_TIMEOUT.subcode, 2207052, 2207020, 2207004, 2207005]);
/** Instagram did not take a picture from the address it was given: another address may do. */
export const pictureNotTaken = (err) => Boolean(err.details?.mediaDownloadTimeout) || err.details?.graphCode === 9004 || PICTURE_SUBCODES.includes(err.details?.graphSubcode);

/**
 * One picture's container (image_url): only when Meta could not download the picture in time it is asked again, at most
 * twice more after a short wait (nothing public exists yet at this step, so a repeat can never make a second post).
 * Any other failure, and the carousel and media_publish steps, are never repeated here.
 */
async function createCarouselItem({ url, body, n, shouldAbort, wait }) {
  const stopIfAsked = () => {
    if (shouldAbort?.()) throw new AppError('publishing_stopped', 'Publishing was stopped before every picture was sent; it can resume later');
  };
  let r = await request(url, { method: 'POST', body });
  for (const ms of ITEM_RETRY_WAITS_MS) {
    if (!isMediaTimeout(r)) return r;
    stopIfAsked();
    await wait(ms);
    stopIfAsked();                                          // a stop pressed during the wait sends nothing more
    r = await request(url, { method: 'POST', body });
  }
  if (isMediaTimeout(r)) {
    throw new IntegrationError(`Instagram could not download picture ${n} in time, even after 3 tries. The pictures that were sent are saved.`, { retryable: true, status: r.status, hint: `Press Publish again in a few minutes: it goes on from picture ${n}.`, details: { mediaDownloadTimeout: true, graphCode: r.json.error.code } });
  }
  return r;
}

/** Instagram clearly did not take the request: a refusal in its own words that is neither a passing problem (is_transient, codes 1 and 2) nor a server fault. */
function isClearNo(r) {
  const e = r.json?.error;
  return r.status >= 400 && r.status < 500 && r.status !== 408 && e?.code > 2 && !e.is_transient;
}

/**
 * Publish an image carousel step by step: one container per picture (image_url, is_carousel_item), one CAROUSEL
 * container with the children and caption, then media_publish. `state` ({ items, carouselId, sendingAt, mediaId }) is saved by
 * the caller after each step, so a crash resumes without a second carousel or a second publish. `sendingAt` is the mark "it may be live": saved just
 * before media_publish, back to what it was only after a clear no or when nothing left this PC (null: no try ever got that far). Instagram fetches each
 * picture from its public link (JPEG) when the item container is made. `aiLabel` asks for the "AI info" label: Meta takes
 * it on the carousel container only (changelog, 16 Dec 2026). `beforeSend`: the caller's last look, asked only once
 * Instagram says that the carousel is ready and not published; what it throws stops the send.
 */
export async function instagramPublishCarousel({ token, userId, version, imageUrls, caption, aiLabel = false, state = {}, onState, shouldAbort, beforeSend, wait = sleep }) {
  if (!Array.isArray(imageUrls) || imageUrls.length < 2 || imageUrls.length > 10) throw new AppError('invalid', 'An Instagram carousel needs 2 to 10 pictures');
  const qs = (p) => form({ ...p, access_token: token });
  let s = { items: [], ...state };
  if (!s.carouselId) {
    for (let i = s.items.length; i < imageUrls.length; i += 1) {
      if (shouldAbort?.()) throw new AppError('publishing_stopped', 'Publishing was stopped before every picture was sent; it can resume later');
      const r = await createCarouselItem({ url: `${GRAPH}/${version}/${userId}/media`, body: qs({ image_url: imageUrls[i], is_carousel_item: 'true' }), n: i + 1, shouldAbort, wait });
      if (!r.ok || !r.json?.id) throw graphError(r, `carousel picture ${i + 1}`);
      s = { ...s, items: [...s.items, r.json.id] };
      await onState(s);
    }
    for (const [i, id] of s.items.entries()) await waitContainer({ token, version, containerId: id, what: `picture ${i + 1}`, shouldAbort });
    if (shouldAbort?.()) throw new AppError('publishing_stopped', 'Publishing was stopped before the carousel was made; it can resume later');
    const r = await request(`${GRAPH}/${version}/${userId}/media`, { method: 'POST', body: qs({ media_type: 'CAROUSEL', children: s.items.join(','), caption, is_ai_generated: aiLabel ? 'true' : undefined }) });
    if (!r.ok || !r.json?.id) throw graphError(r, 'carousel creation');
    s = { ...s, carouselId: r.json.id, createdAt: new Date().toISOString(), sendingAt: null };
    await onState(s);
  }
  if (!s.mediaId) {
    const code = await waitContainer({ token, version, containerId: s.carouselId, what: 'the carousel', shouldAbort });
    if (code === 'PUBLISHED') {
      s = { ...s, sendingAt: s.sendingAt ?? new Date().toISOString() };                      // live, whatever becomes of the search
      await onState(s);
      const found = await instagramFindRecent({ token, version, userId, caption, sinceIso: s.createdAt ?? new Date(Date.now() - 2 * 3600_000).toISOString() });
      if (!found) {
        // Live already, but not found by its caption yet: never publish the same carousel a second time.
        throw new IntegrationError('Instagram says this carousel is already published, but the post was not found yet. Check your Instagram profile and mark it posted.', { details: { alreadyPublished: true, carouselId: s.carouselId } });
      }
      s = { ...s, mediaId: found.id };
      await onState(s);
    }
  }
  if (!s.mediaId) {
    const quota = await instagramPublishingQuota({ token, version, userId });
    if (quota && quota.total && quota.used >= quota.total) throw new IntegrationError(`Instagram publishing limit reached (${quota.used}/${quota.total} in 24 h)`, { retryable: true });
    await beforeSend?.();
    if (shouldAbort?.()) throw new AppError('publishing_stopped', 'Publishing was stopped just before the final publish step');
    const before = s;
    s = { ...s, sendingAt: s.sendingAt ?? new Date().toISOString() };
    await onState(s);
    const r = await request(`${GRAPH}/${version}/${userId}/media_publish`, { method: 'POST', body: qs({ creation_id: s.carouselId }) }).catch(async (err) => {
      if (err.details?.notSent) await onState(before);                                     // no connection: nothing left this PC
      throw err;
    });
    if (!r.ok || !r.json?.id) {
      const err = graphError(r, 'carousel publish');
      if (isClearNo(r)) await onState(before);                                             // the doubt of an earlier try stays
      else err.details = { ...err.details, uncertain: true };                              // no clear answer: it may be live
      throw err;
    }
    s = { ...s, mediaId: r.json.id, ...issueOf(r.json) };
    await onState(s);
  }
  const media = await instagramMedia({ token, version, mediaId: s.mediaId });
  return { mediaId: s.mediaId, permalink: media.permalink, timestamp: media.timestamp, state: s, configIssue: s.configIssue ?? null };
}

export async function instagramInsights({ token, version, mediaId }) {
  const values = {};
  const unavailable = {};
  const keep = (metric, d) => {
    const n = givenNumber(d?.values?.[0]?.value ?? d?.total_value?.value);
    if (n !== null) values[metric] = n;
  };
  // Ask for all metrics; if the API rejects some, fall back to one-by-one so one bad metric
  // does not hide the rest.
  const one = async (metrics) => request(`${GRAPH}/${version}/${mediaId}/insights?metric=${metrics.join(',')}&access_token=${encodeURIComponent(token)}`);
  let r = await one(IG_METRICS);
  if (r.ok) {
    for (const d of r.json?.data ?? []) keep(d.name, d);
  } else {
    if (r.json?.error?.code === 190) throw graphError(r, 'insights');
    for (const m of IG_METRICS) {
      r = await one([m]);
      if (r.ok) keep(m, r.json?.data?.[0]);
      else unavailable[m] = r.json?.error?.message?.slice(0, 160) ?? `HTTP ${r.status}`;
    }
  }
  for (const m of IG_METRICS) if (!(m in values) && !(m in unavailable)) unavailable[m] = 'Not returned by the API for this media';
  return { values, unavailable };
}

export async function instagramComments({ token, version, mediaId }) {
  const r = await request(`${GRAPH}/${version}/${mediaId}/comments?fields=id,text,timestamp,username&limit=50&access_token=${encodeURIComponent(token)}`);
  if (!r.ok) throw graphError(r, 'comment fetch');
  return (r.json?.data ?? []).map((c) => ({ remoteId: c.id, author: c.username, text: c.text ?? '', publishedAt: c.timestamp }));
}

/** A zero-row comments response is not proof that the Reel has no comments. */
export async function instagramCommentCount({ token, version, mediaId }) {
  const graph = process.env.ASM_TEST_IG_GRAPH ?? GRAPH;
  const r = await request(`${graph}/${version}/${mediaId}?fields=id,comments_count&access_token=${encodeURIComponent(token)}`);
  if (!r.ok) throw graphError(r, 'comment count');
  const count = r.json?.comments_count;
  if (!Number.isInteger(count) || count < 0) {
    throw new IntegrationError('Instagram returned no readable comments and did not provide a comment count. Comment access could not be verified.');
  }
  return count;
}

export async function instagramReply({ token, version, commentId, text }) {
  const graph = process.env.ASM_TEST_IG_GRAPH ?? GRAPH;
  const r = await request(`${graph}/${version}/${commentId}/replies`, { method: 'POST', body: form({ message: text, access_token: token }) });
  if (!r.ok) throw graphError(r, 'reply');
  return r.json?.id;
}

/**
 * Send a private reply (DM) to a commenter via Instagram's messages endpoint.
 * The account must have instagram_business_manage_comments.
 * One message per comment; Instagram adds a link to the commented post.
 */
export async function instagramPrivateReply({ token, version, userId, commentId, text, message = null }) {
  // Read at call time: keyword-dm.js imports this module statically, so it may use a cached
  // copy; reading the env here lets tests point at a local mock without cache-busting this file.
  const graph = process.env.ASM_TEST_IG_GRAPH ?? 'https://graph.instagram.com';
  const r = await request(`${graph}/${version}/${userId}/messages`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    // `message` is a whole message (e.g. a button template); else plain text.
    body: JSON.stringify({ recipient: { comment_id: commentId }, message: message ?? { text } }),
  });
  if (!r.ok) throw graphError(r, 'private reply');
  return { recipientId: r.json?.recipient_id, messageId: r.json?.message_id };
}

/**
 * One page of comments for a media item, with paging cursor.
 * Returns { comments: [{ remoteId, text, publishedAt, username, fromId }], after }.
 * Use `after` from the previous call to get the next page; null when done.
 */
export async function instagramCommentsPage({ token, version, mediaId, after = null }) {
  // Read at call time (same reason as instagramPrivateReply above).
  const graph = process.env.ASM_TEST_IG_GRAPH ?? 'https://graph.instagram.com';
  const cursor = after ? `&after=${encodeURIComponent(after)}` : '';
  // replies{...} asks for replies nested under each top-level comment. Instagram paginates replies
  // separately inside each comment object; we flatten them here so runPost sees a uniform list.
  const fields = 'id,text,timestamp,username,from%7Bid,username%7D,replies%7Bid,text,timestamp,username,from%7Bid,username%7D%7D';
  const r = await request(`${graph}/${version}/${mediaId}/comments?fields=${fields}&limit=50${cursor}&access_token=${encodeURIComponent(token)}`);
  if (!r.ok) throw graphError(r, 'comments page');
  const toComment = (c) => ({
    remoteId: c.id,
    text: c.text ?? '',
    publishedAt: c.timestamp,
    username: c.username ?? '',
    fromId: c.from?.id ?? null,
  });
  // Replies are treated like top-level comments: their own id is used as recipient.comment_id
  // when sending the private reply (Meta Private Replies API accepts a reply's comment id).
  const comments = [];
  for (const c of (r.json?.data ?? [])) {
    comments.push(toComment(c));
    // A reply keeps its thread's first comment: the DM rules judge the thread too (a reply under a pitch is not a viewer
    // asking), and no public reply ever goes inside someone else's thread.
    const inThread = (reply) => ({ ...toComment(reply), parentId: c.id, parentText: c.text ?? '' });
    for (const reply of (c.replies?.data ?? [])) {
      comments.push(inThread(reply));
    }
    // Only the first page of a thread's replies comes nested: a long thread ("plus" × 60 under his pinned comment)
    // is read on through the comment's own replies edge.
    let replyAfter = c.replies?.paging?.next ? (c.replies?.paging?.cursors?.after ?? null) : null;
    for (let page = 1; replyAfter && page <= MAX_REPLY_PAGES; page += 1) {
      const more = await request(`${graph}/${version}/${c.id}/replies?fields=${REPLY_FIELDS}&limit=50&after=${encodeURIComponent(replyAfter)}&access_token=${encodeURIComponent(token)}`);
      if (!more.ok) throw graphError(more, 'comment replies');
      for (const reply of (more.json?.data ?? [])) comments.push(inThread(reply));
      replyAfter = more.json?.paging?.next ? (more.json?.paging?.cursors?.after ?? null) : null;
    }
  }
  const nextAfter = r.json?.paging?.next ? (r.json?.paging?.cursors?.after ?? null) : null;
  return { comments, after: nextAfter };
}

// A thread's further reply pages read per comment per run (50 each): enough for any thread under his videos, bounded so
// one huge thread cannot spend the account's API calls.
const MAX_REPLY_PAGES = 4;
const REPLY_FIELDS = 'id,text,timestamp,username,from%7Bid,username%7D';
