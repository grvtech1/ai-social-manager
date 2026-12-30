// Facebook Page (graph.facebook.com). Verified against Meta docs on 2026-10-15 (Graph v26.0, 29 Jul 2026): a Page
// access token from a user who can CREATE_CONTENT on the Page, with pages_show_list, pages_read_engagement and
// pages_manage_posts (numbers also need read_insights and pages_manage_engagement; a Reel's cover, POST /{video}/thumbnails
// on 17 Oct, needs pages_manage_engagement and pages_read_user_content).
// Reels: POST /{page}/video_reels upload_phase=start → the file itself to rupload.facebook.com/video-upload/{version}/
// {video} (OAuth header, offset, file_size) → upload_phase=finish, video_state=PUBLISHED; 3–90 s, 9:16, 30 API Reels
// per 24 h. Pictures go up as the files themselves (multipart `source`, published=false), then one /{page}/feed post
// with attached_media: unlike Instagram, no public link is needed. A user token pasted in the dashboard is exchanged
// (app ID + secret) for a long-lived one, whose Page token does not expire; the token is never shown again.
import fs from 'node:fs';
import path from 'node:path';
import { request, form, givenNumber, retryableStatus, madeSince } from './http.js';
import { getAccount, saveAccount } from './oauth.js';
import { AppError, IntegrationError, MissingRequirementError } from '../core/errors.js';
import { sleep } from '../core/util.js';
import { metaInEnglish, withMetaRaw } from './meta-errors.js';
import { withMetaDetails } from './meta-details.js';

// Base URLs are overridable only so contract tests can point at a local mock server.
const GRAPH = process.env.ASM_TEST_FB_GRAPH ?? 'https://graph.facebook.com';
export const FACEBOOK_GRAPH = GRAPH; // the direct way to Instagram (instagram-direct.js) asks the same address
const RUPLOAD = process.env.ASM_TEST_FB_RUPLOAD ?? 'https://rupload.facebook.com/video-upload';
const POLL_MS = Number(process.env.ASM_TEST_FB_POLL_MS ?? 10_000);

export const FACEBOOK_PUBLISH_SCOPE = 'pages_manage_posts';
// Reading the Page and its Reel numbers; posting is added only while publishing from the app is on, with
// pages_read_user_content for his chosen cover on a Reel (POST /{video}/thumbnails also needs pages_manage_engagement).
const READ_SCOPES = Object.freeze(['pages_show_list', 'pages_read_engagement', 'pages_manage_engagement', 'read_insights']);
// The two Instagram ones let a Reel go to Instagram as a file, with no public link (instagram-direct.js): asked for, never required.
export const INSTAGRAM_SCOPES = Object.freeze(['instagram_basic', 'instagram_content_publish']);
const POST_SCOPES = Object.freeze([FACEBOOK_PUBLISH_SCOPE, 'pages_read_user_content', ...INSTAGRAM_SCOPES]);
export const REEL_MAX_SECONDS = 90;
// Facebook ids: a Page or video is digits, a Page post is "<page>_<post>".
const NUMERIC_ID = /^\d{1,30}$/;
const POST_ID = /^\d{1,30}(_\d{1,30})?$/;
// Reel metrics (video_insights, lifetime) and where each name the app stores comes from.
// Reach (post_impressions_unique) is not asked for: Facebook refuses it for Reels ("(#100) The value must be a valid
// insights metric", 37 Reels by 2 Dec 2026), and one refused name failed the whole batch, costing nine single requests
// per Reel. Reach stays a listed number, shown as unavailable with this reason.
export const FB_REEL_REACH_UNAVAILABLE = 'Facebook no longer gives Reel reach (post_impressions_unique is refused for Reels)';
const REEL_METRICS = Object.freeze(['fb_reels_total_plays', 'blue_reels_play_count', 'fb_reels_replay_count', 'post_video_avg_time_watched', 'post_video_view_time', 'post_video_followers', 'post_video_likes_by_reaction_type', 'post_video_social_actions']);
const AS = Object.freeze({ fb_reels_total_plays: 'views', blue_reels_play_count: 'plays', fb_reels_replay_count: 'replays', post_video_followers: 'follows' });
const SOURCE = Object.freeze({
  // reach keeps its key so FB_METRICS lists it (shown as unavailable); its source name is not requested any more. If Facebook
  // gives Reel reach again: add it back to REEL_METRICS and AS, and drop the reach line in facebookReelInsights' unavailable loop.
  views: 'fb_reels_total_plays', plays: 'blue_reels_play_count', replays: 'fb_reels_replay_count', reach: 'post_impressions_unique', follows: 'post_video_followers',
  fb_reels_avg_watch_time: 'post_video_avg_time_watched', fb_reels_view_total_time: 'post_video_view_time', likes: 'post_video_likes_by_reaction_type',
  comments: 'post_video_social_actions', shares: 'post_video_social_actions',
});
export const FB_METRICS = Object.freeze(Object.keys(SOURCE));

/** What the app asks for in this mode: posting only while publishing from the app is on, as for Instagram and YouTube. */
export function facebookScopes(settings) {
  const mode = settings?.publishing?.mode ?? 'export_only';
  return mode === 'publish_approved' || mode === 'auto' ? [...READ_SCOPES, ...POST_SCOPES] : [...READ_SCOPES];
}

const tokenHint = (scopes) => `developers.facebook.com/tools/explorer → your app → Get User Access Token with ${scopes.join(', ')} → Generate Access Token (allow your Page) → copy it into Publishing → Facebook → Paste a token.`;
const TOKEN_HINT = tokenHint([...READ_SCOPES, ...POST_SCOPES]);
const COVER_HINT = `A Reel's cover needs pages_manage_engagement and pages_read_user_content on the Page token. ${TOKEN_HINT}`;
const pathId = (id, pattern, what) => {
  const value = String(id ?? '');
  if (!pattern.test(value)) throw new IntegrationError(`Facebook gave an unexpected ${what} id`, { details: { [what]: value.slice(0, 40) } });
  return encodeURIComponent(value);
};

function graphError(r, what) {
  return withMetaDetails(facebookRefusal(r, what), r.json?.error ?? {});
}

function facebookRefusal(r, what) {
  const e = r.json?.error ?? {};
  const code = e.code;
  if (code === 190) return new MissingRequirementError('Facebook refused the Page token (expired or revoked)', 'Connect the Facebook Page again in Publishing → Facebook.');
  if ([4, 17, 32, 613].includes(code) || e.is_transient) return new IntegrationError(`Facebook rate limit during ${what}`, { retryable: true, status: 429 });
  if (code === 10 || (code >= 200 && code < 300)) {
    const refused = metaInEnglish({ message: e.message ?? 'missing permission', subcode: e.error_subcode, platform: 'Facebook' });
    return withMetaRaw(new MissingRequirementError(`Facebook did not allow the ${what}: ${refused.text}`, `The token needs pages_manage_posts and Create-content access to the Page. ${TOKEN_HINT}`), refused.raw);
  }
  // Meta's words in English (they come in the account's language); the original ones go to the log (err.metaRaw, never in details).
  const english = metaInEnglish({ message: `${e.error_user_title ? `${e.error_user_title}: ` : ''}${e.error_user_msg ?? e.message ?? `HTTP ${r.status}`}`, subcode: e.error_subcode, platform: 'Facebook' });
  return withMetaRaw(new IntegrationError(`Facebook ${what} failed: ${english.text}`.slice(0, 400), { retryable: retryableStatus(r.status), status: r.status, hint: english.hint }), english.raw);
}

const absolute = (u) => (!u ? null : /^https:\/\//.test(u) ? u : `https://www.facebook.com${String(u).startsWith('/') ? '' : '/'}${u}`);
const stopped = (when) => new AppError('publishing_stopped', `Publishing was stopped ${when}; it can resume later`);

async function appCreds(secrets) {
  const id = await secrets.get('facebook_app_id');
  const secret = await secrets.get('facebook_app_secret');
  if (!id || !secret) throw new MissingRequirementError('The Facebook app ID or app secret is not set', 'Meta App Dashboard → your app → App settings → Basic: copy App ID and App secret into Setup → Secrets (Facebook).');
  return { id, secret };
}

async function debugToken({ token, id, secret }) {
  const r = await request(`${GRAPH}/debug_token?input_token=${encodeURIComponent(token)}&access_token=${encodeURIComponent(`${id}|${secret}`)}`);
  if (!r.ok || !r.json?.data) throw graphError(r, 'token check');
  return r.json.data;
}

async function exchangeForLongLived({ token, id, secret }) {
  const q = new URLSearchParams({ grant_type: 'fb_exchange_token', client_id: id, client_secret: secret, fb_exchange_token: token });
  const r = await request(`${GRAPH}/oauth/access_token?${q}`);
  if (!r.ok || !r.json?.access_token) throw graphError(r, 'long-lived token exchange');
  return r.json.access_token;
}

async function pageInfo({ version, pageId, token }) {
  const r = await request(`${GRAPH}/${version}/${pathId(pageId, NUMERIC_ID, 'Page')}?fields=id,name,link&access_token=${encodeURIComponent(token)}`);
  if (!r.ok || !r.json?.id) throw graphError(r, 'Page check');
  return r.json;
}

/** The Instagram account linked to the Page: { id, username }, null when there is none, undefined when it could not be read (never an error). */
async function linkedInstagram({ version, pageId, token }) {
  const r = await request(`${GRAPH}/${version}/${pathId(pageId, NUMERIC_ID, 'Page')}?fields=instagram_business_account{id,username}&access_token=${encodeURIComponent(token)}`).catch(() => null);
  if (!r?.ok || !r.json?.id) return undefined;
  const linked = r.json.instagram_business_account;
  return NUMERIC_ID.test(String(linked?.id)) ? { id: String(linked.id), username: linked.username ?? null } : null;
}

/** The Page to post to: the one asked for, the only one, or a question back (409 choose_page, Pages without tokens). */
function choosePage(pages, pageId) {
  const list = pages.filter((p) => NUMERIC_ID.test(String(p.id)))
    .map((p) => ({ id: String(p.id), name: String(p.name ?? p.id), token: p.access_token, tasks: Array.isArray(p.tasks) ? p.tasks : null }))
    .map((p) => ({ ...p, canPost: !p.tasks || p.tasks.includes('CREATE_CONTENT') }));
  if (!list.length) throw new MissingRequirementError('No Facebook Page is managed with this login', 'Create a Page (facebook.com/pages/create), or tick your Page when Facebook asks which Pages the app may use, then paste a new token.');
  const chosen = pageId ? list.find((p) => p.id === String(pageId)) : list.length === 1 ? list[0] : null;
  if (pageId && !chosen) throw new AppError('not_found', 'That Page is not managed with this login', { status: 404 });
  if (!chosen) throw new AppError('choose_page', 'Choose the Facebook Page the app posts to', { status: 409, details: { pages: list.map(({ id, name, canPost }) => ({ id, name, canPost })) } });
  if (!chosen.canPost) throw new MissingRequirementError(`You cannot post on "${chosen.name}" with this login`, 'Choose a Page where you are an admin or editor (Create content).');
  if (!chosen.token) throw new MissingRequirementError(`Facebook gave no Page token for "${chosen.name}"`, TOKEN_HINT);
  return chosen;
}

/**
 * Connect the Page from a token pasted in the dashboard (never in chat): a user token is exchanged for a long-lived one
 * and the chosen Page's token (which then does not expire) is kept in the Windows secret store; a Page token is kept
 * only when it does not expire. In Export-only mode no posting permission is needed (least privilege, as for Instagram
 * and YouTube). Returns the account row, never a token.
 */
export async function facebookConnectWithToken({ db, secrets, settings, token, pageId = null }) {
  const asked = facebookScopes(settings);
  const hint = tokenHint(asked);
  const pasted = String(token ?? '').trim();
  if (!/^[A-Za-z0-9_-]{40,}$/.test(pasted)) throw new MissingRequirementError('That does not look like a Facebook access token', hint);
  const { id, secret } = await appCreds(secrets);
  const version = settings.publishing.facebook.graphVersion;
  const info = await debugToken({ token: pasted, id, secret });
  if (!info.is_valid) throw new MissingRequirementError('This Facebook token is not valid (expired or revoked)', `Make a new one and paste it again. ${hint}`);
  const scopes = Array.isArray(info.scopes) ? info.scopes : [];
  const needed = ['pages_show_list', 'pages_read_engagement', ...(asked.includes(FACEBOOK_PUBLISH_SCOPE) ? [FACEBOOK_PUBLISH_SCOPE] : [])];
  const missing = needed.filter((s) => !scopes.includes(s));
  if (missing.length) throw new MissingRequirementError(`The token lacks permission: ${missing.join(', ')}`, hint);
  let page;
  if (String(info.type).toUpperCase() === 'PAGE') {
    if (Number(info.expires_at ?? 0) !== 0) throw new MissingRequirementError('This Page token expires in about an hour', 'Paste the USER token from Graph API Explorer instead: the app turns it into a Page token that does not expire.');
    const p = await pageInfo({ version, pageId: info.profile_id, token: pasted });
    page = { id: String(p.id), name: p.name, token: pasted, tasks: null, link: p.link ?? null };
  } else {
    const long = await exchangeForLongLived({ token: pasted, id, secret });
    const r = await request(`${GRAPH}/${version}/me/accounts?fields=id,name,access_token,tasks&limit=100&access_token=${encodeURIComponent(long)}`);
    if (!r.ok) throw graphError(r, 'Page list');
    const chosen = choosePage(r.json?.data ?? [], pageId);
    const p = await pageInfo({ version, pageId: chosen.id, token: chosen.token });
    page = { ...chosen, link: p.link ?? null };
  }
  if (!NUMERIC_ID.test(page.id)) throw new IntegrationError('Facebook gave an unexpected Page id');
  const instagram = scopes.includes('instagram_basic') ? { instagram: await linkedInstagram({ version, pageId: page.id, token: page.token }) ?? null } : {};
  await secrets.setJson('facebook_tokens', { page_token: page.token, page_id: page.id, page_name: page.name, obtained_at: Date.now(), source: 'pasted_token' });
  return saveAccount(db, 'facebook', {
    status: 'connected', account_id: page.id, account_name: page.name, scopes, token_expires_at: null, connected_at: new Date().toISOString(), last_error: null,
    details: { link: page.link, tasks: page.tasks, ...instagram },
  });
}

export async function facebookToken({ secrets }) {
  const t = await secrets.getJson('facebook_tokens');
  if (!t?.page_token || !t?.page_id) throw new MissingRequirementError('Facebook is not connected', 'Connect your Page in Publishing → Facebook.');
  if (!NUMERIC_ID.test(String(t.page_id))) throw new MissingRequirementError('The stored Facebook Page record is not valid', 'Connect your Page again in Publishing → Facebook.');
  return t;
}

/**
 * The daily check (accounts.refresh): the Page token still works. A refused token marks the account expired, any
 * other lasting refusal (permission or Page removed) marks it in error; a passing hiccup keeps it connected with a note.
 */
export async function facebookCheck({ db, secrets, settings }) {
  const t = await facebookToken({ secrets });
  const version = settings.publishing.facebook.graphVersion;
  const r = await request(`${GRAPH}/${version}/${pathId(t.page_id, NUMERIC_ID, 'Page')}?fields=id,name&access_token=${encodeURIComponent(t.page_token)}`);
  if (r.ok && r.json?.id) {
    const { scopes, details } = getAccount(db, 'facebook');
    const instagram = scopes.includes('instagram_basic') ? await linkedInstagram({ version, pageId: t.page_id, token: t.page_token }) : undefined;
    saveAccount(db, 'facebook', { status: 'connected', last_error: null, ...(instagram === undefined ? {} : { details: { ...details, instagram } }) });
    return 'token ok';
  }
  const err = graphError(r, 'Page check');
  const status = r.json?.error?.code === 190 ? 'expired' : err.retryable ? 'connected' : 'error';
  saveAccount(db, 'facebook', { status, last_error: err.message });
  return err.message;
}

export function facebookDisconnect({ db, secrets }) {
  secrets.remove('facebook_tokens');
  return saveAccount(db, 'facebook', { status: 'disconnected', account_id: null, account_name: null, scopes: [], token_expires_at: null, last_error: 'Local token deleted. To remove the app\'s access fully: Facebook → Settings → Business integrations.', details: {} });
}

/** A Reel's state on Facebook: { videoStatus, publishingPhase, publishStatus, error, permalink }. */
export async function facebookReelStatus({ token, version, videoId }) {
  const r = await request(`${GRAPH}/${version}/${pathId(videoId, NUMERIC_ID, 'video')}?fields=status,permalink_url&access_token=${encodeURIComponent(token)}`);
  if (!r.ok) throw graphError(r, 'Reel status check');
  const st = r.json?.status ?? {};
  const failed = [st.uploading_phase, st.processing_phase, st.publishing_phase].find((p) => p?.status === 'error');
  const error = failed ? failed.errors?.[0]?.message ?? failed.error?.message ?? 'processing error'
    : ['error', 'upload_failed', 'expired'].includes(st.video_status) ? st.video_status : null;
  return { videoStatus: st.video_status ?? null, publishingPhase: st.publishing_phase?.status ?? null, publishStatus: st.publishing_phase?.publish_status ?? null, error, permalink: absolute(r.json?.permalink_url) };
}

/**
 * Publish a Reel step by step: start, upload the file, finish. `state` ({ videoId, uploaded, finishSent, finished })
 * is saved by the caller after each step: a crash resumes without a second upload, and a finish that already reached
 * Facebook is recognised from the video's own status, so the Reel is never published twice.
 */
export async function facebookPublishReel({ token, pageId, version, filePath, description, isAiGenerated = false, durationSec = null, state = {}, onState, shouldAbort }) {
  if (durationSec !== null && durationSec > REEL_MAX_SECONDS) {
    throw new AppError('invalid', `Facebook Reels can be at most ${REEL_MAX_SECONDS} seconds; this video is ${Math.round(durationSec)} s`, { hint: 'Publish a shorter cut, or post this one on Facebook by hand.' });
  }
  const qs = (p) => form({ ...p, access_token: token });
  const page = pathId(pageId, NUMERIC_ID, 'Page');
  let s = { ...state };
  if (!s.videoId) {
    const r = await request(`${GRAPH}/${version}/${page}/video_reels`, { method: 'POST', body: qs({ upload_phase: 'start' }) });
    if (!r.ok || !r.json?.video_id) throw graphError(r, 'Reel upload start');
    pathId(r.json.video_id, NUMERIC_ID, 'video');
    s = { ...s, videoId: String(r.json.video_id) };
    await onState(s);
  }
  // Facebook has the finish once it is publishing (or has published): a second one is never needed.
  const publishingOnFacebook = (st) => ['published', 'scheduled'].includes(st?.publishStatus) || ['in_progress', 'complete'].includes(st?.publishingPhase);
  if (!s.uploaded) {
    if (shouldAbort?.()) throw stopped('before the upload');
    const size = fs.statSync(filePath).size;
    const r = await request(`${RUPLOAD}/${version}/${pathId(s.videoId, NUMERIC_ID, 'video')}`, {
      method: 'POST',
      headers: { Authorization: `OAuth ${token}`, offset: '0', file_size: String(size), 'Content-Type': 'application/octet-stream', 'Content-Length': String(size) },
      body: fs.createReadStream(filePath),
      timeoutMs: 15 * 60_000,
    });
    if (!r.ok || r.json?.success === false) throw graphError(r, 'Reel upload');
    s = { ...s, uploaded: true };
    await onState(s);
  }
  // A finish sent before a crash: Facebook's own status says whether it arrived; only one that did not is sent again.
  if (!s.finished && s.finishSent && publishingOnFacebook(await facebookReelStatus({ token, version, videoId: s.videoId }))) {
    s = { ...s, finished: true };
    await onState(s);
  }
  if (!s.finished) {
    if (shouldAbort?.()) throw stopped('just before the final publish step');
    s = { ...s, finishSent: true };
    await onState(s);
    const r = await request(`${GRAPH}/${version}/${page}/video_reels`, { method: 'POST', body: qs({ upload_phase: 'finish', video_id: s.videoId, video_state: 'PUBLISHED', description, is_ai_generated: isAiGenerated ? 'true' : undefined }) });
    // A video is published once: a finish refused because an earlier one arrived meanwhile is not a failure.
    if ((!r.ok || r.json?.success === false) && !publishingOnFacebook(await facebookReelStatus({ token, version, videoId: s.videoId }).catch(() => null))) {
      throw graphError(r, 'Reel publish');
    }
    s = { ...s, finished: true };
    await onState(s);
  }
  // Facebook processes the Reel after "finish": wait until it says published.
  const deadline = Date.now() + 10 * 60_000;
  for (;;) {
    const st = await facebookReelStatus({ token, version, videoId: s.videoId });
    if (st.error) throw new IntegrationError(`Facebook could not take the Reel: ${st.error}`, { details: { containerFailed: true } });
    if (st.publishStatus === 'published' || (st.videoStatus === 'ready' && st.publishingPhase === 'complete')) {
      return { videoId: s.videoId, permalink: st.permalink ?? `https://www.facebook.com/reel/${s.videoId}/`, state: s };
    }
    if (Date.now() > deadline) throw new IntegrationError('Facebook is still processing the Reel after 10 minutes', { retryable: true, details: { stillProcessing: true } });
    if (shouldAbort?.()) throw stopped('while Facebook processed the Reel');
    await sleep(POLL_MS);
  }
}

/**
 * His chosen cover on a Reel of the Page (Meta's Reels guide, "Add a custom cover photo for your reel": POST
 * /{video}/thumbnails): the picture itself, as the preferred thumbnail; 10 MB at most, the video's 9:16.
 */
export async function facebookSetReelCover({ token, version, videoId, file }) {
  const video = pathId(videoId, NUMERIC_ID, 'video');
  const body = new FormData();
  body.set('source', await fs.openAsBlob(file, { type: /\.png$/i.test(file) ? 'image/png' : 'image/jpeg' }), path.basename(file));
  body.set('is_preferred', 'true');
  body.set('access_token', token);
  const r = await request(`${GRAPH}/${version}/${video}/thumbnails`, { method: 'POST', body, timeoutMs: 2 * 60_000 });
  if (r.ok && r.json?.success !== false) return true;
  const code = r.json?.error?.code;
  if (code === 10 || (code >= 200 && code < 300)) throw new MissingRequirementError(`Facebook did not allow the Reel cover: ${r.json.error.message ?? 'missing permission'}`, COVER_HINT);
  throw graphError(r, 'Reel cover');
}

/**
 * A post on the Page with this exact text, made at or after `sinceIso` (when it was sent): how a post sent just before
 * a crash is found, never an older post with the same text.
 */
export async function facebookFindRecentPost({ token, version, pageId, message, sinceIso = null, exclude = new Set() }) {
  const r = await request(`${GRAPH}/${version}/${pathId(pageId, NUMERIC_ID, 'Page')}/posts?fields=id,message,created_time,permalink_url&limit=15&access_token=${encodeURIComponent(token)}`);
  // An answer without the list is a search that failed, never "the post is not there".
  if (!r.ok || !Array.isArray(r.json?.data)) throw graphError(r, 'recent posts lookup');
  const norm = (x) => String(x ?? '').replace(/\s+/g, ' ').trim().slice(0, 200);
  const made = madeSince(sinceIso);
  return r.json.data.find((p) => !exclude.has(String(p.id)) && made(p.created_time) && norm(p.message) === norm(message)) ?? null;
}

/**
 * A Reel on the Page with this exact description, made at or after `sinceIso` (when this post's publishing began) and
 * not one of `exclude` (already another video's): an older Reel with the same description is never taken for it.
 */
export async function facebookFindRecentReel({ token, version, pageId, description, sinceIso = null, exclude = new Set() }) {
  const r = await request(`${GRAPH}/${version}/${pathId(pageId, NUMERIC_ID, 'Page')}/video_reels?fields=id,description,created_time,permalink_url&limit=15&access_token=${encodeURIComponent(token)}`);
  if (!r.ok) throw graphError(r, 'recent Reels lookup');
  const norm = (x) => String(x ?? '').replace(/\s+/g, ' ').trim().slice(0, 200);
  const made = madeSince(sinceIso);
  const found = (r.json?.data ?? []).find((v) => NUMERIC_ID.test(String(v.id)) && !exclude.has(String(v.id)) && made(v.created_time) && norm(v.description) === norm(description));
  return found ? { id: String(found.id), permalink: absolute(found.permalink_url) ?? `https://www.facebook.com/reel/${found.id}/` } : null;
}

// 506: Facebook calls the post a duplicate, so one with this text may already be on the Page.
const DUPLICATE_POST = 506;

/**
 * Whether an answer to the post request proves Facebook made no post: an HTTP 4xx (never 408) with a Graph error that
 * is not transient, not one of the "unknown" codes (-1, 1, 2) and not the duplicate-post code. Any other answer may
 * follow a post that was made.
 */
function surelyRefused({ status, json }) {
  const e = json?.error;
  return status >= 400 && status < 500 && status !== 408 && Number.isInteger(e?.code) && e.code > 2 && e.code !== DUPLICATE_POST && !e.is_transient;
}

/**
 * The one request that makes the post. The send is saved first; only a certain "no" (the request never left, or it was
 * refused) puts the record back as it was before the error goes on. Every other end keeps it.
 */
async function sendFeedPost({ token, version, page, caption, state, onState }) {
  const now = new Date().toISOString();
  // A second send keeps the first one's `sentAt`, so a later search still reaches back to the first post.
  const sent = { ...state, postSent: true, sentAt: state.sentAt ?? now, ...(state.postSent ? { lastSentAt: now } : {}) };
  await onState(sent);
  const media = Object.fromEntries(state.photoIds.map((id, i) => [`attached_media[${i}]`, JSON.stringify({ media_fbid: id })]));
  let r;
  try {
    r = await request(`${GRAPH}/${version}/${page}/feed`, { method: 'POST', body: form({ message: caption, ...media, access_token: token }) });
  } catch (err) {
    if (err.details?.notSent) await onState(state);
    throw err;
  }
  if (!r.ok || !r.json?.id) {
    if (surelyRefused(r)) await onState(state);
    throw graphError(r, 'post');
  }
  pathId(r.json.id, POST_ID, 'post');
  const made = { ...sent, postId: String(r.json.id) };
  await onState(made);
  return made;
}

const CHECK_PAGE = 'Check your Facebook Page: open it and look for the post. If it is there, mark it as posted. If it is not there, use "Send to Facebook again".';
const unconfirmed = (what, hint = null) => new IntegrationError(`${what} ${CHECK_PAGE}`, { hint, details: { uncertain: true } });

/**
 * For a post request that went out with no post id coming back: the id of that post, when the Page shows it. A search
 * that fails proves nothing, and ends here. One that finds nothing proves nothing either (a post can be missed): it
 * answers null, "send", only with his "Send to Facebook again" (`sendAgain`). A match with an unusable id never does.
 */
async function findSentPost({ token, version, pageId, caption, sentAt, sendAgain }) {
  let found;
  try {
    // A state saved before `sentAt` was kept: the last day, as before.
    found = await facebookFindRecentPost({ token, version, pageId, message: caption, sinceIso: sentAt ?? new Date(Date.now() - 24 * 3600_000).toISOString() });
  } catch (err) {
    throw unconfirmed(`Facebook may already have this post, and the app could not search your Page (${err.message}), so it was not sent again.`, err.hint);
  }
  if (found && POST_ID.test(String(found.id))) return String(found.id);
  if (!found && sendAgain) return null;
  throw unconfirmed('Facebook may already have this post, so the app did not send it again.');
}

/** One picture on the Page as an unpublished photo, from the file itself: its id. `what` names it in an error. */
export async function facebookPutPhoto({ token, version, pageId, file, what = 'picture upload' }) {
  const body = new FormData();
  body.set('source', await fs.openAsBlob(file, { type: 'image/jpeg' }), path.basename(file));
  body.set('published', 'false');
  body.set('access_token', token);
  const r = await request(`${GRAPH}/${version}/${pathId(pageId, NUMERIC_ID, 'Page')}/photos`, { method: 'POST', body, timeoutMs: 5 * 60_000 });
  if (!r.ok || !r.json?.id) throw graphError(r, what);
  pathId(r.json.id, NUMERIC_ID, 'photo');
  return String(r.json.id);
}

/** The largest copy of a photo that Facebook keeps: { width, height, source } or null. */
export async function facebookPhotoImage({ token, version, photoId }) {
  const r = await request(`${GRAPH}/${version}/${pathId(photoId, NUMERIC_ID, 'photo')}?fields=images&access_token=${encodeURIComponent(token)}`);
  if (!r.ok) throw graphError(r, 'picture address');
  return (r.json?.images ?? []).reduce((best, i) => (i.width > (best?.width ?? 0) ? i : best), null);
}

/** Deletes a photo this app put on the Page (page-picture.js); only ever called with an id Facebook gave a moment before. */
export async function facebookDeletePhoto({ token, version, photoId }) {
  const r = await request(`${GRAPH}/${version}/${pathId(photoId, NUMERIC_ID, 'photo')}?access_token=${encodeURIComponent(token)}`, { method: 'DELETE', timeoutMs: 15_000 });
  if (!r.ok) throw graphError(r, 'picture removal');
}

/**
 * Publish pictures as one Page post: each picture uploaded unpublished from the file itself, then the post with all
 * of them. `state` ({ photoIds, postSent, sentAt, lastSentAt, postId }) is saved after each step. A post already sent is
 * looked for by its text, and sent a second time only with `sendAgain` (his own confirmation).
 */
export async function facebookPublishPhotos({ token, pageId, version, files, caption, state = {}, onState, shouldAbort, sendAgain = false }) {
  if (!Array.isArray(files) || files.length < 1 || files.length > 10) throw new AppError('invalid', 'A Facebook post takes 1 to 10 pictures');
  const page = pathId(pageId, NUMERIC_ID, 'Page');
  let s = { photoIds: [], ...state };
  if (!s.postId) {
    for (let i = s.photoIds.length; i < files.length; i += 1) {
      if (shouldAbort?.()) throw stopped('before every picture was sent');
      const id = await facebookPutPhoto({ token, version, pageId, file: files[i], what: `picture ${i + 1} upload` });
      s = { ...s, photoIds: [...s.photoIds, id] };
      await onState(s);
    }
    if (s.postSent) {
      const found = await findSentPost({ token, version, pageId, caption, sentAt: s.sentAt, sendAgain });
      if (found) {
        s = { ...s, postId: found };
        await onState(s);
      }
    }
    if (!s.postId) {
      if (shouldAbort?.()) throw stopped('just before the post was made');
      s = await sendFeedPost({ token, version, page, caption, state: s, onState });
    }
  }
  const p = await request(`${GRAPH}/${version}/${pathId(s.postId, POST_ID, 'post')}?fields=permalink_url&access_token=${encodeURIComponent(token)}`);
  return { postId: s.postId, permalink: (p.ok && absolute(p.json?.permalink_url)) || `https://www.facebook.com/${s.postId}`, state: s };
}

/** Reel numbers (lifetime). Values the API leaves out or refuses are listed in `unavailable`, never guessed. */
export async function facebookReelInsights({ token, version, videoId }) {
  const video = pathId(videoId, NUMERIC_ID, 'video');
  const one = (metrics) => request(`${GRAPH}/${version}/${video}/video_insights?metric=${metrics.join(',')}&access_token=${encodeURIComponent(token)}`);
  const raw = {};
  const refused = {};
  let r = await one(REEL_METRICS);
  if (r.ok) {
    for (const d of r.json?.data ?? []) raw[d.name] = d.values?.[0]?.value;
  } else {
    if (r.json?.error?.code === 190) throw graphError(r, 'Reel numbers');
    for (const m of REEL_METRICS) {
      r = await one([m]);
      if (r.ok) raw[m] = r.json?.data?.[0]?.values?.[0]?.value;
      else refused[m] = r.json?.error?.message?.slice(0, 160) ?? `HTTP ${r.status}`;
    }
  }
  const values = {};
  const unavailable = {};
  const sum = (v) => Object.values(v ?? {}).reduce((a, b) => a + (Number(b) || 0), 0);
  const pick = (v, key) => Number(Object.entries(v ?? {}).find(([k]) => k.toLowerCase().includes(key))?.[1] ?? 0);
  const keep = (name, n) => { if (n !== null) values[name] = n; };
  for (const [metric, name] of Object.entries(AS)) keep(name, givenNumber(raw[metric]));
  // Milliseconds, as Facebook gives them (and as Instagram's watch times are stored).
  keep('fb_reels_avg_watch_time', givenNumber(raw.post_video_avg_time_watched));
  keep('fb_reels_view_total_time', givenNumber(raw.post_video_view_time));
  const likes = raw.post_video_likes_by_reaction_type;
  keep('likes', likes && typeof likes === 'object' ? sum(likes) : givenNumber(likes));
  if (raw.post_video_social_actions && typeof raw.post_video_social_actions === 'object') {
    values.comments = pick(raw.post_video_social_actions, 'comment');
    values.shares = pick(raw.post_video_social_actions, 'share');
  }
  // Each missing number with its own reason: the refusal of the metric it comes from, if Facebook gave one.
  for (const name of FB_METRICS) {
    if (!(name in values)) unavailable[name] = name === 'reach' ? FB_REEL_REACH_UNAVAILABLE : refused[SOURCE[name]] ?? 'Not returned by the API for this Reel';
  }
  return { values, unavailable };
}
