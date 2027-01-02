// Publishing orchestration: scheduling, safety gates, duplicate prevention, crash reconciliation.
import fs from 'node:fs';
import path from 'node:path';
import { activeApproval, getItem, getVersion, latestQc, verifyIntegrity } from '../content/store.js';
import { qcCleared } from '../qc/override.js';
import { transition, canTransition } from '../content/states.js';
import { enqueue, backoffMs, RECONCILE_MAX_ATTEMPTS } from '../jobs/queue.js';
import { getOps } from '../core/settings.js';
import { AppError, IntegrationError, MissingRequirementError, PausedError, conflict, invalid, notFound } from '../core/errors.js';
import { keywords, localDate, newId, nowIso, parseJson, sha256File } from '../core/util.js';
import { recheckEvidence } from '../research/evidence.js';
import { getAccount, saveAccount } from './oauth.js';
import { youtubeAccessToken, youtubeFindRecentUpload, youtubeResource, youtubeSetThumbnail, youtubeUpload, youtubeVideoStatus, YOUTUBE_SCOPES, queryOffset } from './youtube.js';
import { configIssueNote, instagramContainerStatus, instagramFindRecent, instagramMedia, instagramPublish, instagramToken, pictureNotTaken, shortcodeOf } from './instagram.js';
import { accessFor, askDirect, directFirst, idForInstagramLogin, isDirect } from './instagram-direct.js';
import { picturesOnPage } from './page-picture.js';
import { FACEBOOK_PUBLISH_SCOPE, REEL_MAX_SECONDS, facebookFindRecentReel, facebookPublishReel, facebookReelStatus, facebookSetReelCover, facebookToken } from './facebook.js';
import { FB_FILE } from '../media/fb-version.js';
import { publishablePlatforms } from '../content/next-step.js';
import { createShare, revokeShare, revokeShares, shareUrl } from './shares.js';
import { tunnelOrigin } from './share-listener.js';
import { publicBaseOrigin } from '../core/local-tools.js';
import { chosenCover, uploadableCover } from '../media/cover-choice.js';
import { youtubeOutcome } from './youtube-outcome.js';
import { namesRepeat, repeatLine, repeatsAllowed, repeatsTold, youtubeDuplicate, youtubeRepeats } from './youtube-duplicate.js';
import { adoptedProgress, checkEarlierUpload, keptForCheck } from './earlier-upload.js';
import { PLATFORM_NAMES, holdMaybeLive, isDoubtful, knownOnYoutube, livePost, mayBeLive, maybeLiveHint, needsManualCheck, otherPostRefusal, publishJobRunning, publishJobWaiting, readSession, replacedWaysOut, stopChecks } from './post-check.js';
import { parsePostUrl } from './post-url.js';
import { SKIPPED_LABEL, facebookOffNow, facebookSkip, isFacebookOn } from './facebook-switch.js';

import { scheduleSnapshots } from '../analytics/snapshots.js';
import { maybeAutoEnableRule } from '../community/keyword-dm.js';
import { assertDiskSpace, MIN_FREE_BYTES } from '../ops/prune.js';
import { VIDEO_CHECKS_HINT } from './meta-errors.js';
import { missReason } from './miss-reason.js';
import { failureDetails } from './meta-details.js';
import { assertInstagramLive } from './instagram-check.js';
import { approvalInvalidMessage } from './revoke-reason.js';
import { filmDeletedAt, filmDeletedLine } from '../media/film-gone.js';
import { paths } from '../config.js';
import { uploadsEarly } from '../../public/js/publish-spacing.js';

// Publishing writes no video files (the render is sent as it is), only logs, the database and saved upload progress:
// it needs far less room than a render (3 GB). 12 Nov: a publish crashed on "ENOSPC" with the disk full.
// Never above the render floor (the tests lower that one, ASM_MIN_FREE_BYTES).
export const PUBLISH_MIN_FREE_BYTES = Math.min(500e6, MIN_FREE_BYTES);
// The hint names the real floor (500 MB, or less when the render floor is lowered), so the two cannot disagree.
const floorText = (bytes) => (bytes >= 1e9 ? `${+(bytes / 1e9).toFixed(1)} GB` : `${Math.round(bytes / 1e6)} MB`);
export const PUBLISH_DISK_HINT = `Free at least ${floorText(PUBLISH_MIN_FREE_BYTES)}: Operations → clean up old renders, or empty Downloads and the recycle bin. Nothing was sent; the app tries this post again by itself.`;

// Hint shown when a Facebook publish fails because the FB cut was never made (e.g. imported
// renders that pre-date afterRenderFiled). Exported so tests can pin the exact text.
export const publisherFbHint = "Facebook version not available yet — on the video page click 'Create Facebook version' (imported video does not need re-rendering).";

// Hint shown when the FB cut exists but is awaiting the creator's review (needsReview && !reviewedAt).
export const publisherFbReviewHint = "Review the Facebook cut and click 'Facebook cut looks good' — then it will publish to Facebook.";

/**
 * Guard called inside publishFacebook before the upload. Throws MissingRequirementError when the
 * FB cut is not yet confirmed by the creator (needsReview && !reviewedAt).
 * Exported for unit tests; callers pass the parsed fbVersion and whether the file exists.
 */
export function publishFacebookGuard({ fb, fileExists }) {
  if (fb && fileExists && fb.needsReview && !fb.reviewedAt) {
    throw new MissingRequirementError(
      'Facebook version is ready but creator has not confirmed yet',
      publisherFbReviewHint,
    );
  }
}

const FB_STARTED_HINT = 'The app has started making the 90 second Facebook version. When it is ready, watch it on the video page, press "Facebook version looks good", then publish to Facebook. Untick Facebook to publish the other platforms now.';

/**
 * Why Facebook cannot take this approved video yet, or null. A video longer than a Reel goes as its Facebook version:
 * it must exist and, when the app marked it for review, be confirmed. 9 Dec: 5 posts were scheduled anyway and failed
 * at publish time. Returns { error, startForRender } (startForRender: the render whose version should be started).
 */
export function facebookNotReady(db, contentId) {
  const approval = activeApproval(db, contentId);
  const render = approval ? db.get('SELECT id, duration_s, timings_json, dir FROM renders WHERE id = ?', approval.render_id) : null;
  if (!render || !(Number(render.duration_s) > REEL_MAX_SECONDS)) return null;
  const fb = parseJson(render.timings_json, {}).fbVersion ?? null;
  const made = Boolean(fb && typeof render.dir === 'string' && render.dir && fs.existsSync(path.join(render.dir, FB_FILE)));
  if (made && fb.needsReview && !fb.reviewedAt) {
    return { error: new MissingRequirementError('Facebook version is ready but creator has not confirmed yet', `${publisherFbReviewHint} Untick Facebook to publish the other platforms now.`), startForRender: null };
  }
  if (made) return null;
  const error = new MissingRequirementError(`This video is ${Math.round(render.duration_s)} s, longer than a Facebook Reel (${REEL_MAX_SECONDS} s), and its Facebook version is not made yet`, FB_STARTED_HINT);
  return { error, startForRender: render.id };
}

/** Starts the Facebook version of an approved render (manual: the cut is marked for his review). One job at a time. */
export function startFacebookVersion(db, renderId) {
  enqueue(db, { type: 'content.fb_version', payload: { renderId, manual: true }, idempotencyKey: `fb:${renderId}:manual`, maxAttempts: 2, allowRepeat: true });
}

export { PausedError };

const OPEN_POST_STATES = ['pending', 'scheduled', 'uploading', 'needs_reconciliation', 'processing_remote'];
/**
 * Instagram Trial Reels (Meta's trial_params, both Instagram APIs since 3 Dec 2025): shown to non-followers first.
 * MANUAL = he shares it with his followers himself in the Instagram app; SS_PERFORMANCE = Instagram does, if it does well.
 */
export const TRIAL_STRATEGIES = Object.freeze(['MANUAL', 'SS_PERFORMANCE']);
/** A post's saved Trial Reel choice, only when it is one of the two (a restored or edited row never sends anything else). */
export const trialOf = (post) => {
  const t = parseJson(post?.options_json, {})?.trial;
  return TRIAL_STRATEGIES.includes(t) ? t : null;
};
/**
 * After Instagram refuses a Trial Reel (account does not yet meet the follower requirement),
 * persist the ineligibility on the account so the publish dialog stops offering Trial Reel.
 * Merges immutably into the existing details so no prior detail is lost.
 */
export function recordTrialReelIneligible(db) {
  const account = getAccount(db, 'instagram');
  const merged = { ...account.details, trialReelIneligible: true, trialReelIneligibleAt: nowIso() };
  saveAccount(db, 'instagram', { details: merged });
}

/**
 * Clear the Trial Reel ineligibility flag so the publish dialog offers Trial Reel again.
 * Merges immutably: all other details fields are preserved.
 */
export function resetTrialReelIneligible(db) {
  const account = getAccount(db, 'instagram');
  const { trialReelIneligible: _removed, trialReelIneligibleAt: _removedAt, ...rest } = account.details ?? {};
  saveAccount(db, 'instagram', { details: rest });
}

/**
 * What a post past its slot does (Setup → Publishing): published within the grace minutes, or later only under
 * "publish_if_within_window" inside the late window; otherwise it is missed and waits for him.
 */
export function lateDecision(settings, scheduledAt, now = Date.now()) {
  const lateMinutes = (now - new Date(scheduledAt).getTime()) / 60_000;
  const policy = settings.publishing.missedPolicy;
  if (!(lateMinutes > settings.publishing.missedGraceMinutes)) return { publish: true, late: false, lateMinutes, policy };
  return { publish: policy === 'publish_if_within_window' && lateMinutes <= settings.publishing.lateWindowHours * 60, late: true, lateMinutes, policy };
}

/** How often a Reel that may be live is tried on its one container before he is asked (the first send, then each resume). */
const UNCLEAR_TRIES = 3;

/** After both quick temporary-link tries ended in an Instagram ERROR container: the next try waits at least this long. */
export const IG_LATER_RETRY_SEC = 15 * 60;

/** A temporary link whose name came too late (nothing was sent). Short, so a Reel still makes its slot's grace after waiting. */
export const IG_LATE_LINK_RETRY_SEC = 5 * 60;

/** When a post that reached nothing (offline) is tried again: 30 s, 1, 2, 4 min, then every 5 min. */
export const offlineRetryMs = (attemptNo) => Math.min(5 * 60_000, 30_000 * 2 ** Math.max(0, attemptNo - 1));

/** A container the platform refused before any publish request went out: it can never be live, so Retry may start fresh.
 * Once a publish (Instagram media_publish -> mediaId, Facebook finish -> finishSent) was sent, the session stays. */
function deadBeforePublish(db, postId, err) {
  if (!err.details?.containerFailed) return false;
  const s = readSession(db.get('SELECT upload_session_json FROM posts WHERE id = ?', postId)?.upload_session_json) ?? {};
  return !s.mediaId && !s.finishSent && !s.finished;
}

function setPost(db, postId, fields) {
  const cols = Object.keys(fields);
  db.run(`UPDATE posts SET ${cols.map((c) => `${c} = ?`).join(', ')}, updated_at = ? WHERE id = ?`, ...cols.map((c) => fields[c]), nowIso(), postId);
}

const facebookOffError = (hint) => new MissingRequirementError('Post to Facebook is off', `Turn it on in Settings > Accounts. ${hint}`);

/**
 * W0.5: a Facebook post whose turn came while "Post to Facebook" was off (or whose slot fell in such a time). Nothing is sent and no
 * attempt is started: the post ends "missed" with the plain reason, so the Facebook adapter is never called and the missed-slot
 * policy never posts it later. The video's state moves back to approved only when no other post of it is live or still on its way.
 */
function skipFacebookSlot(db, post, skip, log, finishAttempt = null) {
  setPost(db, post.id, { state: 'missed', last_error: skip.message, recovery_hint: skip.hint });
  finishAttempt?.('skipped', skip.message); // a claimed post: its attempt ends here
  const others = db.get(`SELECT 1 AS x FROM posts WHERE content_id = ? AND id != ? AND state IN ('published', ${OPEN_POST_STATES.map(() => '?').join(', ')})`, post.content_id, post.id, ...OPEN_POST_STATES);
  if (!others) moveContent(db, post.content_id, 'approved', skip.message);
  log(skip.message, null, 'warn');
  return { skipped: SKIPPED_LABEL, facebookOff: true };
}

/**
 * A claimed post that must not go out after all: its item was cancelled, or (with `approvalId`) that approval was
 * revoked meanwhile. The post ends cancelled with a plain reason and nothing is sent. Returns true when stopped.
 */
export function stoppedBeforeUpload(db, post, approvalId, { finishAttempt = () => {}, log = () => {} } = {}) {
  const cancelled = getItem(db, post.content_id).state === 'cancelled';
  const revoked = approvalId ? Boolean(db.get('SELECT revoked_at FROM approvals WHERE id = ?', approvalId)?.revoked_at) : false;
  if (!cancelled && !revoked) return false;
  const msg = cancelled ? 'Content was cancelled before this upload could start: nothing was sent.' : 'The approval was revoked before this upload could start: nothing was sent.';
  // A Reel an earlier try may have made live is not cancelled away: he looks at it.
  if (!holdMaybeLive(db, post.content_id, ['scheduled', 'uploading'], post.id)) setPost(db, post.id, { state: 'cancelled', last_error: msg });
  finishAttempt('cancelled', msg);
  log(msg, null, 'warn');
  return true;
}

export { needsManualCheck };

/** His two ways out of the manual check, by the buttons' names on the new pages and on the old page. */
const waysOut = (name, what = 'video') => `Open ${name}: if the ${what} is there, press "I posted it myself" (old page: "Record manual post") and paste its link; if it is not there, press Retry to upload it again.`;

/** Stops a post whose saved progress cannot be read, leaving that text as it is. Returns { hint, needsManualCheck }. */
function holdUnreadable(db, post) {
  const next = knownOnYoutube(post) ? 'Press "Check platform" in the list of posts (new pages: "Open publishing tools"): YouTube is asked about the video it already has.'
    : waysOut(PLATFORM_NAMES[post.platform]);
  const hint = `The saved upload record of this post cannot be read, so nothing was sent. ${next}`;
  setPost(db, post.id, { state: 'needs_reconciliation', last_error: null, recovery_hint: hint });
  return { hint, needsManualCheck: !knownOnYoutube(post) };
}

function moveContent(db, contentId, to, reason) {
  const item = getItem(db, contentId);
  if (item.state !== to && canTransition(item.state, to)) transition(db, contentId, to, { reason, actor: 'publisher' });
}

export function schedulePublishing(db, settings, contentId, { platforms, at = null, mode = 'publish', actor = 'owner', options = {}, expectedApprovalId }) {
  if (settings.publishing.mode === 'export_only') {
    throw new MissingRequirementError('Publishing mode is "Export only"', 'Switch to "Publish approved posts" in Setup → Publishing, or use Export for a manual upload.');
  }
  const trial = options?.instagram?.trial ?? null;
  if (trial !== null && !TRIAL_STRATEGIES.includes(trial)) throw invalid('Choose how the Trial Reel reaches your followers: MANUAL (you share it) or SS_PERFORMANCE (Instagram does, if it does well)');
  const item = getItem(db, contentId);
  const approval = activeApproval(db, contentId);
  if (expectedApprovalId !== undefined && approval?.id !== expectedApprovalId) throw conflict('The approval changed while publishing was open', 'Open Publish again and check the current version.');
  if (!approval || !item.approved_version_id) throw conflict('Only approved content can be published', 'Approve the current version first.');
  const gone = filmDeletedAt(db.get('SELECT dir, video_path FROM renders WHERE id = ?', approval.render_id));
  if (gone) throw conflict(filmDeletedLine(gone)); // nothing to send: said at the press, not by a failed post later
  const when = at ? new Date(at) : new Date();
  if (Number.isNaN(when.getTime())) throw invalid('Invalid publish time');
  if (when.getTime() < Date.now() - 5 * 60_000) throw invalid('That time is in the past');
  if (!platforms?.length) throw invalid('Choose at least one platform');
  if (new Set(platforms).size !== platforms.length) throw invalid('Choose each platform only once');
  // One request is atomic: a later account or duplicate failure must roll back earlier jobs.
  let fbBlock = null;
  try {
  return db.tx(() => {
  const created = [];
  let repeating = []; // the uploads on YouTube that this one repeats with his yes
  for (const platform of platforms) {
    if (!settings.publishing.platforms.includes(platform)) throw invalid(`${platform} is not enabled in Setup → Publishing`);
    if (!publishablePlatforms(item).includes(platform)) throw invalid(`${platform} is not selected for this video`);
    if (platform === 'facebook' && !isFacebookOn(db) && when.getTime() <= Date.now() + 60_000) throw facebookOffError('Or untick Facebook to publish the other platforms now, or choose a later time.');
    const account = getAccount(db, platform);
    if (account.status !== 'connected') throw new MissingRequirementError(`${PLATFORM_NAMES[platform] ?? platform} is not connected (${account.status})`, 'Connect it in Publishing → Accounts, or use Export for a manual upload.');
    const existing = db.get('SELECT * FROM posts WHERE content_id = ? AND platform = ? AND version_id = ?', contentId, platform, approval.version_id);
    // Its own stopped upload that may be live does not block this version: the publish step goes on with that one.
    const live = livePost(db, contentId, platform, isDoubtful(existing) ? existing.id : '');
    if (needsManualCheck(live)) throw conflict(`${PLATFORM_NAMES[platform]}: an earlier upload of this video waits for your check`, live.approval_id === approval.id ? waysOut(PLATFORM_NAMES[platform]) : replacedWaysOut(platform));
    if (isDoubtful(live)) throw conflict(`${PLATFORM_NAMES[platform]}: an earlier upload of this video may already be there, so nothing was sent.`, maybeLiveHint(PLATFORM_NAMES[platform]));
    if (live) throw conflict(`Already posted on ${platform}: ${live.remote_url}`, 'Duplicate publication is blocked. Create a new content item for a genuinely new video.');
    fbBlock = platform === 'facebook' ? facebookNotReady(db, contentId) : null;
    if (fbBlock) throw fbBlock.error;
    // Said at the press, not by an upload that stops when its time has come. The automatic rules have nobody to ask and no yes of his: the upload itself stops.
    const repeats = platform === 'youtube' ? repeatsOf(db, approval, existing?.id) : [];
    const told = repeatsTold(repeats, (r) => r.publishedAt === options.youtube?.repeatOk); // one that went out after he was asked is not in his yes
    const repeatOf = mode === 'auto' ? [] : [...new Set([...repeatsAllowed(existing), ...told])]; // a yes he gave this post before stays
    if (repeatOf.length) repeating = repeatOf;
    const asks = repeats.find((r) => !repeatOf.includes(r.postId));
    if (asks && mode !== 'auto') throw new AppError('youtube_repeat', repeatLine(asks, settings.publishing.timezone), { status: 409, hint: repeatPlanHint(item) });
    const postTrial = platform === 'instagram' ? trial : null;
    const optionsJson = postTrial ? JSON.stringify({ trial: postTrial }) : repeatOf.length ? JSON.stringify({ repeatOf }) : null;
    let postId;
    if (existing) {
      if (OPEN_POST_STATES.includes(existing.state)) throw conflict(`This version is already ${existing.state} on ${platform}`);
      postId = existing.id;
      // A Reel container is made for one choice: a change of Trial Reel choice OR a change of the
      // approved cover starts a fresh upload (the old container already has the old cover baked in).
      const oldApproval = existing.approval_id
        ? db.get('SELECT cover_sha256 FROM approvals WHERE id = ?', existing.approval_id)
        : null;
      const coverChanged = (oldApproval?.cover_sha256 ?? null) !== (approval.cover_sha256 ?? null);
      const changed = trialOf(existing) !== postTrial || coverChanged;
      // An upload already made on Instagram or Facebook may be live: it is kept, and checked before anything new is sent.
      // An unreadable record is left as it is: the publish step refuses it.
      const saved = readSession(existing.upload_session_json);
      const kept = saved ? keptForCheck(platform, saved) : null;
      const fresh = changed && saved ? { upload_session_json: kept ? JSON.stringify(kept) : null } : {};
      stopChecks(db, postId);
      setPost(db, postId, { state: 'scheduled', scheduled_at: when.toISOString(), approval_id: approval.id, mode, last_error: null, recovery_hint: null, options_json: optionsJson, ...fresh });
    } else {
      postId = newId('post');
      db.run(
        `INSERT INTO posts (id, content_id, platform, version_id, approval_id, state, mode, scheduled_at, options_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'scheduled', ?, ?, ?, ?, ?)`,
        postId, contentId, platform, approval.version_id, approval.id, mode, when.toISOString(), optionsJson, nowIso(), nowIso()
      );
    }
    const early = platform === 'youtube' && uploadsEarly(settings.publishing.youtube.uploadEarlyWithPublishAt, when.getTime());
    const attempt = db.get('SELECT COUNT(*) AS n FROM publish_attempts WHERE post_id = ?', postId).n;
    // allowRepeat: a post cancelled from the Posts list keeps a cancelled job under this same key; without it enqueue() hands
    // that dead job back and queues nothing, so the post would read "Scheduled" and never run. A job still queued, running or
    // paused is returned as before, so this can never queue a second one.
    enqueue(db, { type: 'publish.post', payload: { postId }, runAfter: early ? nowIso() : when.toISOString(), maxAttempts: 4, priority: 10, idempotencyKey: `publish:${postId}:${attempt}`, allowRepeat: true });
    created.push(postId);
  }
  db.run('UPDATE content_items SET scheduled_at = ?, updated_at = ? WHERE id = ?', when.toISOString(), nowIso(), contentId);
  if (when.getTime() > Date.now() + 60_000) moveContent(db, contentId, 'scheduled', `Scheduled for ${when.toISOString()}`);
  db.audit(actor, 'publish.schedule', contentId, { platforms, at: when.toISOString(), mode, ...(trial && platforms.includes('instagram') ? { instagramTrial: trial } : {}), ...(repeating.length ? { repeatOf: repeating } : {}) });
  return created;
  });
  } catch (err) {
    // After the rollback: the missing Facebook version is started, so his next step is only to watch and confirm it.
    if (fbBlock?.startForRender && err === fbBlock.error) startFacebookVersion(db, fbBlock.startForRender);
    throw err;
  }
}

export function reschedule(db, settings, contentId, at) {
  const when = new Date(at);
  if (Number.isNaN(when.getTime()) || when.getTime() < Date.now() - 60_000) throw invalid('Choose a future time');
  const waiting = db.all("SELECT id, approval_id, platform, state, options_json FROM posts WHERE content_id = ? AND state IN ('scheduled', 'missed')", contentId);
  const approval = activeApproval(db, contentId);
  if (waiting.some((p) => !approval || p.approval_id !== approval.id)) {
    throw conflict('The approval behind these posts was revoked or replaced', 'Approve the current version, then publish it again.');
  }
  // A missed YouTube post that repeats an upload there, without his yes, stays where it is: at the new time it would only stop. Its Post screen asks him.
  const asks = (p) => (p.platform === 'youtube' && p.state === 'missed' ? repeatsOf(db, approval, p.id).find((r) => !repeatsAllowed(p).includes(r.postId)) : undefined);
  const posts = waiting.filter((p) => !asks(p));
  if (waiting.length && !posts.length) throw new AppError('youtube_repeat', repeatLine(asks(waiting[0]), settings.publishing.timezone), { status: 409, hint: repeatPlanHint(getItem(db, contentId)) });
  return db.tx(() => {
  for (const p of posts) {
    db.run("UPDATE jobs SET status = 'cancelled', updated_at = ? WHERE type = 'publish.post' AND status IN ('queued', 'paused') AND json_extract(payload_json, '$.postId') = ?", nowIso(), p.id);
    stopChecks(db, p.id);
    setPost(db, p.id, { state: 'scheduled', scheduled_at: when.toISOString(), last_error: null });
    const attempt = db.get('SELECT COUNT(*) AS n FROM publish_attempts WHERE post_id = ?', p.id).n;
    enqueue(db, { type: 'publish.post', payload: { postId: p.id }, runAfter: when.toISOString(), maxAttempts: 4, priority: 10, idempotencyKey: `publish:${p.id}:${attempt}:r${Date.now()}` });
  }
  db.run('UPDATE content_items SET scheduled_at = ?, updated_at = ? WHERE id = ?', when.toISOString(), nowIso(), contentId);
  const item = getItem(db, contentId);
  if (posts.length && item.state === 'approved') moveContent(db, contentId, 'scheduled', `Rescheduled to ${when.toISOString()}`);
  db.run('UPDATE calendar_slots SET date = ?, updated_at = ? WHERE content_id = ?', localDate(when, settings.publishing.timezone), nowIso(), contentId);
  return { moved: posts.length, at: when.toISOString() };
  });
}

/** Only a post that waits for his check, with no job working on it, can be closed as "not on my account". */
function assertCanClose(db, post) {
  if (!needsManualCheck(post)) throw conflict('This post does not wait for your check', 'Open the video again to see where this post stands.');
  if (publishJobRunning(db, post.id)) throw conflict('The app is checking this post right now', 'Wait a moment, then try again.');
}

/** Where the video stands once a post of it is closed or held: left alone while another post is on its way, and never "approved" without an approval. */
function settleVideoState(db, contentId, reason) {
  const approval = activeApproval(db, contentId);
  const coming = db.get("SELECT 1 AS coming FROM posts WHERE content_id = ? AND state IN ('scheduled', 'pending', 'uploading', 'processing_remote', 'scheduled_remote') LIMIT 1", contentId);
  if (!approval || coming) return;
  const live = db.get("SELECT 1 AS live FROM posts WHERE content_id = ? AND version_id = ? AND state = 'published' LIMIT 1", contentId, approval.version_id);
  moveContent(db, contentId, live ? 'published' : 'approved', reason);
}

/**
 * One post of a video per platform, where something would be sent: while another post of it is on that platform or may
 * be, this one is held as failed with what to do (Cancel at once, Retry once the other is gone). Returns true when held.
 */
function heldForOtherPost(db, post, { finishAttempt = () => {}, log = () => {} } = {}) {
  const other = livePost(db, post.content_id, post.platform, post.id);
  if (!other) return false;
  const { message, hint } = otherPostRefusal(post, other);
  db.tx(() => {
    setPost(db, post.id, { state: 'failed', last_error: message, recovery_hint: hint });
    finishAttempt('held', message);
    settleVideoState(db, post.content_id, message);
  });
  log(message, null, 'warn');
  return true;
}

/** His press on a post (Retry, Cancel, "Not on my account"), kept in the audit log with who pressed it (owner or phone). */
const auditPress = (db, actor, action, post, more = {}) => db.audit(actor, action, post.id, { contentId: post.content_id, platform: post.platform, ...more });

/** The earlier YouTube uploads that the video of this approval would repeat (youtube-duplicate.js). postId: its own post, never a repeat of itself. */
const repeatsOf = (db, approval, postId = '') => youtubeRepeats(db, { postId, title: getVersion(db, approval.version_id).package.platforms?.youtube?.title, sha256: approval.video_sha256 });

/**
 * `notOnAccount`: his confirmed "it is not on my account" for a post waiting in the manual check, whatever he approved
 * since. The post is closed and its saved upload forgotten, as his Retry forgets it. Nothing is sent or queued: only his
 * next Publish press uploads again. One transaction: a failure part-way leaves the post as it was.
 */
export function cancelPost(db, postId, { notOnAccount = false, actor = 'owner' } = {}) {
  const post = db.get('SELECT * FROM posts WHERE id = ?', postId);
  if (!post) throw notFound('Post');
  const close = notOnAccount === true;
  if (close) assertCanClose(db, post);
  else if (!['scheduled', 'pending', 'missed', 'failed', 'held_for_review'].includes(post.state)) throw conflict(`A ${post.state} post cannot be cancelled here`);
  return db.tx(() => {
    db.run("UPDATE jobs SET status = 'cancelled', updated_at = ? WHERE type = 'publish.post' AND status IN ('queued', 'paused') AND json_extract(payload_json, '$.postId') = ?", nowIso(), postId);
    stopChecks(db, postId);
    setPost(db, postId, close
      ? { state: 'cancelled', upload_session_json: null, recovery_hint: null, last_error: `You confirmed it is not on ${PLATFORM_NAMES[post.platform]}, so this post is closed. Nothing was uploaded.` }
      : { state: 'cancelled', last_error: 'Cancelled by user' });
    if (close) settleVideoState(db, post.content_id, 'Waiting post closed: not on the account');
    else {
      const open = db.get("SELECT COUNT(*) AS n FROM posts WHERE content_id = ? AND state IN ('scheduled', 'pending')", post.content_id).n;
      if (!open) moveContent(db, post.content_id, 'approved', 'Scheduled post cancelled');
    }
    auditPress(db, actor, close ? 'post.close_not_on_account' : 'post.cancel', post);
    return db.get('SELECT * FROM posts WHERE id = ?', postId);
  });
}

/**
 * His Retry. A planned time still ahead is kept (the post goes on then, not at once); a YouTube upload planned more than
 * 15 minutes ahead with "upload early" on is sent now with that publish time, as Publish does. Without `settings` nothing
 * is sent early. One transaction: a failure part-way queues nothing.
 * `repeatOk`: his "Send it as a new video": the upload that stopped it, which its row names, and the older ones do not stop it again.
 */
export function retryPost(db, postId, { settings = null, actor = 'owner', idempotencyKey = null, repeatOk = false } = {}) {
  const post = db.get('SELECT * FROM posts WHERE id = ?', postId);
  if (!post) throw notFound('Post');
  // Instagram said "published" but the Reel was not found and he checked: it is not there. His Retry uploads afresh
  // (a new container: the old one is the one Instagram calls published).
  const manual = needsManualCheck(post);
  if (post.state === 'needs_reconciliation' && !manual) throw conflict('This post is being reconciled with the platform first', 'Wait for reconciliation, or run it from the post.');
  if (manual && publishJobRunning(db, postId)) throw conflict('The app is checking this post right now', 'Wait a moment, then press Retry.');
  if (!manual && !['failed', 'missed'].includes(post.state)) throw conflict(`A ${post.state} post cannot be retried`);
  // Retry sends: refused, with nothing changed, while another post of the video is on that platform or may be.
  const other = livePost(db, post.content_id, post.platform, post.id);
  if (other) {
    const { message, hint } = otherPostRefusal(post, other);
    throw conflict(message, hint);
  }
  const approval = activeApproval(db, post.content_id);
  if (!approval || approval.id !== post.approval_id) throw conflict('The approval for this post was revoked or replaced', manual ? replacedWaysOut(post.platform) : 'Approve the current version and publish it.');
  const planned = new Date(post.scheduled_at).getTime();
  const ahead = planned > Date.now();
  const early = ahead && post.platform === 'youtube' && uploadsEarly(settings?.publishing?.youtube?.uploadEarlyWithPublishAt, planned);
  const hint = ahead ? 'Retry pressed: it goes on at its planned time.' : null;
  const told = repeatOk && post.platform === 'youtube' ? repeatsTold(repeatsOf(db, approval, postId), (r) => namesRepeat(post.last_error, r)) : [];
  const repeatOf = told.length ? [...new Set([...repeatsAllowed(post), ...told])] : null;
  return db.tx(() => {
    stopChecks(db, postId);
    setPost(db, postId, { state: 'scheduled', scheduled_at: ahead ? post.scheduled_at : nowIso(), last_error: null, recovery_hint: hint, ...(manual ? { upload_session_json: null } : {}), ...(repeatOf ? { options_json: JSON.stringify({ ...parseJson(post.options_json, {}), repeatOf }) } : {}) });
    const attempt = db.get('SELECT COUNT(*) AS n FROM publish_attempts WHERE post_id = ?', postId).n;
    enqueue(db, { type: 'publish.post', payload: { postId }, runAfter: ahead && !early ? post.scheduled_at : null, maxAttempts: 4, priority: 10, idempotencyKey: idempotencyKey ?? `publish:${postId}:${attempt}:retry` });
    if (ahead) followPlannedPost(db, post, hint);
    auditPress(db, actor, 'post.retry', post, repeatOf ? { repeatOf } : {});
    return db.get('SELECT * FROM posts WHERE id = ?', postId);
  });
}

function abortCheck(db) {
  return () => {
    const ops = getOps(db);
    return ops.emergencyStop || ops.paused.publishing;
  };
}

/**
 * His chosen cover as the YouTube thumbnail: tried once per upload (session.thumbnail remembers it). A refusal
 * is a note, never a failed publish; the automatic cover is never uploaded. It is tried once, right after the upload: a
 * refusal is retried only by the Apply cover button in Publishing → Posts (applyPostCover).
 * `cover`: the chosen cover the publish step checked against the approval (null: none).
 * Returns { session (a new object when something changed), note }.
 */
export async function youtubeCoverStep({ cover, session, setThumbnail, prepare = uploadableCover, log = () => {} }) {
  let next = session;
  if (cover && !session.thumbnail) {
    try {
      await setThumbnail(await prepare(cover.file));
      next = { ...session, thumbnail: 'set', coverId: cover.id };
      log('YouTube: your chosen cover is the thumbnail');
    } catch (err) {
      // 403 = YouTube declined the thumbnail; anything else is a local failure.
      const said = String(err?.message ?? err).slice(0, 160);
      next = { ...session, thumbnail: err?.status === 403 ? `refused: ${said}` : `failed: ${said}` };
      log(`YouTube did not take the cover (${said})`, null, 'warn');
    }
  }
  const note = next.thumbnail?.startsWith('refused') ? `YouTube did not take the cover (${next.thumbnail.replace(/^refused: ?/, '')}): press Apply cover in Publishing → Posts to try again, or set it in YouTube Studio.`
    : next.thumbnail?.startsWith('failed') ? `Your chosen cover could not be sent to YouTube (${next.thumbnail.replace(/^failed: ?/, '')}): press Apply cover in Publishing → Posts to try again, or set it in YouTube Studio.` : null;
  return { session: next, note };
}

/**
 * His chosen cover on the Facebook Reel, right after it is published (Facebook takes a cover only on a video of the
 * Page): tried once per post (session.cover remembers it). A refusal is a note with the one-click way to try again,
 * never a failed publish; the automatic cover is never uploaded. Returns { session (a new object when something
 * changed), note }.
 */
export async function facebookCoverStep({ cover, session, setCover, prepare = uploadableCover, log = () => {} }) {
  let next = session;
  if (cover && !session.cover) {
    try {
      await setCover(await prepare(cover.file));
      next = { ...session, cover: 'set', coverId: cover.id };
      log('Facebook: your chosen cover is on the Reel');
    } catch (err) {
      const said = String(err?.message ?? err).slice(0, 160);
      next = { ...session, cover: `failed: ${said}` };
      log(`Facebook did not take the cover (${said})`, null, 'warn');
    }
  }
  const note = next.cover?.startsWith('failed') ? `Facebook kept its own cover (${next.cover.slice(8)}): press Apply cover in Publishing → Posts to try again.` : null;
  return { session: next, note };
}

// Where a post keeps "his cover is on it": YouTube's thumbnail, the Facebook Reel's cover. Instagram takes the cover
// only when the Reel is made (cover_url) and has no way to change it afterwards.
const COVER_KEY = Object.freeze({ youtube: 'thumbnail', facebook: 'cover' });

/** The cover he has chosen now for the render a post was published from (null: none chosen, or no approval). */
export function postCover(db, post) {
  const approval = post.approval_id ? db.get('SELECT render_id FROM approvals WHERE id = ?', post.approval_id) : null;
  const render = approval ? db.get('SELECT * FROM renders WHERE id = ?', approval.render_id) : null;
  return render ? chosenCover(render) : null;
}

/** How a page names the cover it shows: its run and id (what Apply cover must still find chosen when it runs). */
const coverChoice = (cover) => `${cover.run}/${cover.id}`;

/**
 * For Publishing → Posts: whether his cover went on this post ({ cover, coverId }), whether Apply cover can run, and the
 * cover it would put on the post now ({ choice, id, file }: the route turns the file into a picture link). `coverOf` finds that
 * cover (the posts list asks once per approval).
 */
export function postCoverInfo(db, post, coverOf = postCover) {
  const key = COVER_KEY[post.platform];
  const session = readSession(post.upload_session_json);
  const chosen = key && session && post.state === 'published' && post.mode !== 'manual' && post.remote_id ? coverOf(db, post) : null;
  return {
    cover: key ? session?.[key] ?? null : null,
    coverId: key ? session?.coverId ?? null : null,
    canApplyCover: Boolean(chosen),
    chosenCover: chosen ? { choice: coverChoice(chosen), id: chosen.id, file: chosen.file } : null,
  };
}

/** Nothing changes on the platforms while the emergency stop is on, publishing is paused or Mode is Export only. */
function assertCanChangePlatforms(db, settings) {
  const ops = getOps(db);
  if (ops.emergencyStop) throw new PausedError('Emergency stop is ON — nothing is changed on the platforms', 'Turn it off in Operations first.');
  if (ops.paused.publishing) throw new PausedError('Publishing is paused', 'Resume publishing in Operations.');
  if (settings.publishing.mode === 'export_only') throw new MissingRequirementError('Publishing mode is "Export only"', 'Change the mode in Setup → Publishing.');
}

/** What a platform must allow before a cover is sent (checked here, so a refusal costs no call). */
function assertCoverPermission(db, platform) {
  if (platform === 'youtube' && !getAccount(db, 'youtube').scopes.includes(YOUTUBE_SCOPES.upload)) {
    throw new MissingRequirementError('YouTube account does not have upload permission', 'Reconnect YouTube in Settings → Accounts to allow uploads.');
  }
  if (platform === 'facebook') {
    if (!isFacebookOn(db)) throw facebookOffError('Then press Apply cover.');
    const scopes = getAccount(db, 'facebook').scopes;
    const missing = ['pages_manage_engagement', 'pages_read_user_content'].filter((s) => !scopes.includes(s));
    if (missing.length) throw new MissingRequirementError(`The Facebook Page token lacks ${missing.join(' and ')}, which a Reel's cover needs`, 'Paste a new token in Publishing → Facebook with those permissions ticked.');
  }
}

// Each press spends platform quota (50 YouTube units): one at a time per post, and not again within a minute.
const COVER_COOLDOWN_MS = 60_000;
const applyingCover = new Set();

/**
 * Publishing → Posts → "Apply cover": the cover he has chosen now goes on a video the app published (YouTube's
 * thumbnail, the Facebook Reel's cover). The page shows that cover and sends its name (`expected`); a cover chosen
 * since (another tab, the phone) is never sent unseen. His press is the go-ahead for that cover on the live post; the
 * exact picture sent (sha256) is kept on the post and in the audit log. Returns { postId, platform, cover }.
 */
export async function applyPostCover({ db, secrets, settings, postId, expected, actor = 'owner', prepare = uploadableCover }) {
  assertCanChangePlatforms(db, settings);
  const post = db.get('SELECT * FROM posts WHERE id = ?', postId);
  if (!post) throw notFound('Post');
  if (post.platform === 'instagram') throw conflict('Instagram does not let apps change a Reel\'s cover after it is posted', 'Set it in the Instagram app: Reel → ⋯ → Edit → Cover.');
  if (!COVER_KEY[post.platform] || post.state !== 'published' || post.mode === 'manual' || !post.remote_id) {
    throw conflict('Only a video the app has published can get its cover from here', 'Publish it first; a video you posted by hand gets its cover where you posted it.');
  }
  const cover = postCover(db, post);
  if (!cover) throw conflict('No cover is chosen for this video', 'Choose one in Studio → Cover, then press Apply cover.');
  if (typeof expected !== 'string' || !expected) throw new AppError('validation_failed', 'Say which cover to apply', { status: 422, hint: 'Press Apply cover in Publishing → Posts: it shows the cover that will go.' });
  if (expected !== coverChoice(cover)) throw conflict('The chosen cover changed after this page was opened', 'Open Publishing again: the button shows the cover that will go.');
  const session = readSession(post.upload_session_json);
  if (!session) throw conflict('The saved upload record of this post cannot be read, so the cover was not sent', 'Set the cover on the platform itself.');
  if (session.coverAt && Date.now() - Date.parse(session.coverAt) < COVER_COOLDOWN_MS) throw conflict('This cover went on less than a minute ago', 'Wait a minute before applying it again.');
  if (applyingCover.has(postId)) throw conflict('The cover is being applied to this post right now', 'Wait for it to finish.');
  assertCoverPermission(db, post.platform);
  applyingCover.add(postId);
  try {
    const file = await prepare(cover.file);
    const sha256 = await sha256File(file);
    // the emergency stop may have been pressed while the picture was being made
    assertCanChangePlatforms(db, settings);
    if (post.platform === 'youtube') {
      try {
        await youtubeSetThumbnail({ accessToken: await youtubeAccessToken({ db, secrets }), videoId: post.remote_id, file });
      } catch (err) {
        if (err?.status === 403) throw conflict(`YouTube did not take the cover (${String(err.message).slice(0, 120)})`, 'Check YouTube Studio to set the cover manually.');
        throw err;
      }
    } else {
      const t = await facebookToken({ secrets });
      await facebookSetReelCover({ token: t.page_token, version: settings.publishing.facebook.graphVersion, videoId: post.remote_id, file });
    }
    const next = { ...session, [COVER_KEY[post.platform]]: 'set', coverId: cover.id, coverSha: sha256, coverAt: nowIso() };
    // a note left by an earlier cover attempt has done its job; any other note stays
    const hint = /cover|thumbnail/i.test(post.recovery_hint ?? '') ? null : post.recovery_hint;
    db.run('UPDATE posts SET upload_session_json = ?, recovery_hint = ?, updated_at = ? WHERE id = ?', JSON.stringify(next), hint, nowIso(), postId);
    db.audit(actor, 'post.cover', postId, { platform: post.platform, cover: `${cover.run}/${cover.id}-${cover.look}`, sha256 });
    return { postId, platform: post.platform, cover: { run: cover.run, id: cover.id, look: cover.look } };
  } finally {
    applyingCover.delete(postId);
  }
}

const NO_COVER_LINK = 'Instagram shows a frame of the video as the cover: set your chosen cover in the Instagram app (Reel → ⋯ → Edit → Cover).';

/**
 * His chosen cover for Instagram: a short-lived share link (cover_url) through the tunnel named on this PC, else an
 * unpublished photo on his Facebook Page (`putOnPage`, page-picture.js), else
 * through the temporary link this step opens (`tunnel`); with none, a note to set it in the Instagram app
 * (Instagram then shows the frame at thumb_offset). `cover`: as checked by the publish step (null: none).
 * Returns { coverUrl, note, release, onPage }: release() when the step ends (it closes a temporary link, or deletes the photo).
 */
export async function instagramCoverStep({ db, cover, postId, origin = tunnelOrigin(), tunnel = null, putOnPage = null, prepare = uploadableCover, log = () => {} }) {
  const nothing = () => {};
  if (!cover) return { coverUrl: null, note: null, release: nothing };
  const photo = !origin && putOnPage ? await putOnPage([await prepare(cover.file)]) : null;
  if (photo) return { coverUrl: photo.urls[0], note: null, release: photo.release, onPage: true };
  let base = origin;
  let release = nothing;
  if (!base && tunnel?.available()) {
    try {
      log('Instagram cover: opening the temporary link; a new link can take a few minutes to start working');
      const lease = await tunnel.acquire();
      base = lease.origin;
      release = lease.release;
    } catch (err) {
      if (err.paused) throw err;                  // Pause or Emergency stop: the whole post waits
      // The app is shutting down: the post is tried again after the next start, not sent now without its cover.
      if (err.details?.appStopping) throw new IntegrationError(err.message, { hint: err.hint ?? null, retryable: true, details: { ...err.details, retryAfterSec: IG_LATE_LINK_RETRY_SEC } });
      log(`Instagram cover: the temporary link did not open (${err.message})`, null, 'warn');
    }
  }
  if (!base) return { coverUrl: null, note: NO_COVER_LINK, release: nothing };
  try {
    const file = await prepare(cover.file);
    return { coverUrl: shareUrl(base, createShare(db, { filePath: file, postId }), file), note: null, release };
  } catch (err) {
    release();
    throw err;
  }
}

const REPEAT_HINT = 'Nothing was uploaded. Open its Post screen: "Send it as a new video" uploads it all the same. Two copies of one video get very few views, so hide the old one on YouTube then.';
/** Once the video is out somewhere its title stays: a new one would end the approval that YouTube still needs. */
const repeatPlanHint = (item) => `Nothing was scheduled. ${item.state === 'published' ? 'Leave' : 'Change the YouTube title, leave'} YouTube out, or press "Send it to YouTube too" on its Post screen.`;

async function publishYoutube({ db, secrets, settings, post, pkg, render, cover, saveSession, log, heartbeat }) {
  // Scope gate: the stored account must have youtube.upload; read-only accounts were connected
  // before publishing was enabled or reconnected in export_only mode.
  const ytAccount = getAccount(db, 'youtube');
  if (!ytAccount.scopes.includes(YOUTUBE_SCOPES.upload)) {
    throw new MissingRequirementError('YouTube account does not have upload permission', 'Reconnect YouTube in Settings → Accounts to allow uploads.');
  }
  const accessToken = await youtubeAccessToken({ db, secrets });
  let session = parseJson(post.upload_session_json, {});
  if (!session.videoId) {
    const dup = youtubeDuplicate(db, { postId: post.id, title: pkg.platforms.youtube.title, sha256: render.video_sha256, allowed: repeatsAllowed(post) });
    if (dup) throw new MissingRequirementError(repeatLine(dup, settings.publishing.timezone), REPEAT_HINT);
    const publishAt = uploadsEarly(settings.publishing.youtube.uploadEarlyWithPublishAt, new Date(post.scheduled_at).getTime()) ? post.scheduled_at : null;
    let lastPct = -1;
    const video = await youtubeUpload({
      accessToken, filePath: render.video_path, resource: youtubeResource(pkg, settings, { publishAt }), session, notifySubscribers: settings.publishing.youtube.notifySubscribers,
      onSession: async (s) => { session = { ...session, ...s, publishAt }; saveSession(session); },
      onProgress: (done, total) => {
        heartbeat();
        const pct = Math.floor((done / total) * 4) * 25;
        if (pct !== lastPct) { lastPct = pct; log(`YouTube upload ${pct}%`); }
      },
      shouldAbort: abortCheck(db),
    });
    session = { ...session, videoId: video.id };
    saveSession(session);
  }
  const videoId = session.videoId;
  // The cover is set right after the upload, as before. YouTube's thumbnails.set page (Nov 2026) asks to wait for
  // processingStatus=succeeded, but only the manual Apply cover button would set it later (the verify job only reads the
  // status), so gating on it would drop his chosen cover on most Shorts. A refusal is a note that names that button.
  const thumb = await youtubeCoverStep({ cover, session, setThumbnail: (file) => youtubeSetThumbnail({ accessToken, videoId, file }), log });
  if (thumb.session !== session) {
    session = thumb.session;
    saveSession(session);
  }
  const coverNote = thumb.note;
  // Processing can outlive this job. A durable verify job handles it without a second upload.
  const status = await youtubeVideoStatus({ accessToken, videoId: session.videoId });
  const url = `https://www.youtube.com/shorts/${session.videoId}`;
  const outcome = youtubeOutcome(status, { requestedPublishAt: session.publishAt });
  return {
    remoteId: session.videoId,
    url,
    ...outcome,
    note: [outcome.note, coverNote].filter(Boolean).join(' ') || null,
  };
}

// The video's link lives only as long as Instagram's try (the temporary link itself closes after 30 min at most).
const VIDEO_LINK_MINUTES = 30;

/**
 * Some Instagram accounts take a Reel only from a public link, never as an upload: container creation answers "The
 * parameter video_url is required" (his account, 17 Oct). `publish(url)` is first tried as configured (url = null:
 * the upload); on that answer the video goes through the temporary link (at most two attempts: original + one automatic
 * retry when the first container ends in ERROR, e.g. because the Cloudflare tunnel dropped while Instagram was
 * downloading). Any other error, or no temporary link to open, goes on as it was; a temporary link that does not open
 * keeps Instagram's own reason first. `log` receives plain-English job-history messages; `shouldAbort` is checked
 * between the two attempts so a cancel stops the second container from being created.
 */
export async function instagramWithVideoLink({ db, postId, filePath, tunnel, publish, log = () => {}, shouldAbort = null }) {
  let needsLink;
  try {
    return await publish(null);
  } catch (err) {
    if (!err?.details?.needsVideoUrl || !tunnel?.available?.()) throw err;
    needsLink = err;
  }

  // Try with the temporary link. If the container fails with ERROR (tunnel dropped, Cloudflare blip),
  // make one more attempt automatically. The loop runs at most twice.
  for (let attempt = 1; attempt <= 2; attempt++) {
    if (attempt === 2) {
      if (shouldAbort?.()) throw new AppError('publishing_stopped', 'Publishing was stopped before the second temporary-link attempt');
      log('Temporary link container failed; starting one more attempt automatically');
    }
    let lease;
    try {
      log('Opening the temporary link for the video; a new link can take a few minutes to start working');
      lease = await tunnel.acquire();
    } catch (linkErr) {
      if (linkErr.paused) throw linkErr;          // waits like any paused post, and goes on when resumed
      const late = Boolean(linkErr.details?.linkLate);
      throw new IntegrationError(`${needsLink.message}; the temporary link for the video did not open (${linkErr.message})`.slice(0, 400), {
        hint: linkErr.hint ?? null, retryable: late || Boolean(linkErr.retryable), status: needsLink.status, details: { ...needsLink.details, linkFailed: true, ...(late ? { retryAfterSec: IG_LATE_LINK_RETRY_SEC } : {}) },
      });
    }
    const token = createShare(db, { filePath, postId, ttlMinutes: VIDEO_LINK_MINUTES });
    let threw;
    let result;
    try {
      result = await publish(shareUrl(lease.origin, token, filePath), attempt);
    } catch (err) {
      threw = err;
    } finally {
      revokeShare(db, token);
      lease.release();
    }
    if (!threw) return result;

    // A container that failed before publish (ERROR, not PUBLISHED/uncertain): auto-retry once.
    const canAutoRetry = attempt === 1
      && threw.details?.containerFailed === true
      && !threw.details?.uncertain
      && !threw.details?.alreadyPublished;
    if (!canAutoRetry) {
      // Second attempt ended in ERROR: surface a clear message so the owner knows what happened.
      if (attempt === 2 && threw.details?.containerFailed && !threw.details?.uncertain && !threw.details?.alreadyPublished) {
        // keep Instagram's own reason so the job history still says what went wrong. Nothing went live (both containers
        // ended in ERROR), and the same file has gone out minutes later (Ep.5/9/11/12): the job tries again later itself.
        throw new IntegrationError(`Instagram could not process the video after two temporary-link attempts (${threw.message})`.slice(0, 400), {
          retryable: true, hint: VIDEO_CHECKS_HINT, details: { containerFailed: true, retryAfterSec: IG_LATER_RETRY_SEC },
        });
      }
      throw threw;
    }
    // The first try's container is dead: forgotten now, so no later ending (a late or paused second link) resumes it.
    if (deadBeforePublish(db, postId, threw)) setPost(db, postId, { upload_session_json: null });
  }

  // Should not be reached (the loop returns or throws in every path).
  throw new IntegrationError('Instagram could not process the video after two temporary-link attempts', { details: { containerFailed: true } });
}

/**
 * The cover of a Reel while it is published: first an unpublished photo on his Facebook Page, and `byLink()` swaps that for a
 * link once the photo did not do. It never stops the video: if it cannot be prepared, the Reel goes with a note.
 * `made`: a saved direct container has its cover already; only a new container needs one again (then through a link).
 */
async function openReelCover({ db, secrets, settings, cover, postId, tunnel, made, log }) {
  const step = (putOnPage) => instagramCoverStep({ db, cover, postId, tunnel, putOnPage, log }).catch((err) => {
    if (err.paused || err.details?.appStopping) throw err;
    log(`Instagram cover left out (${err.message})`, null, 'warn');
    return { coverUrl: null, note: `Your chosen cover could not be prepared (${String(err.message).slice(0, 120)}): set it in the Instagram app.`, release: () => {} };
  });
  const none = { coverUrl: null, note: null, release: () => {}, onPage: true };
  let shown = made ? none : await step((files) => picturesOnPage({ db, secrets, settings, files, log }));
  return {
    url: () => shown.coverUrl,
    note: () => shown.note,
    isPagePhoto: () => Boolean(shown.onPage && shown.coverUrl),
    release: () => shown.release(),
    byLink: async () => {
      if (!shown.onPage) return;
      await shown.release();
      shown = none;
      shown = await step(null);
    },
  };
}

async function publishInstagram({ db, secrets, settings, post, pkg, render, cover, saveSession, log, heartbeat, tunnel = null }) {
  // Scope gate: the stored account must have the publish scope; read-only accounts were connected
  // before publishing was enabled or reconnected in export_only mode.
  const igAccount = getAccount(db, 'instagram');
  if (!igAccount.scopes.includes('instagram_business_content_publish')) {
    throw new MissingRequirementError('Instagram account does not have publishing permission', 'Reconnect Instagram in Settings → Accounts to allow publishing.');
  }
  const t = await instagramToken({ db, secrets });
  await assertInstagramLive({ db, secrets, settings }); // Meta is asked now: a dead token fails here in a second, before any upload
  const version = settings.publishing.instagram.graphVersion;
  let publicUrl = null;
  if (settings.publishing.instagram.uploadMethod === 'public_url') {
    // The base comes only from data/local-tools.json on this PC (never the dashboard), checked before a link is made.
    const origin = publicBaseOrigin();
    publicUrl = shareUrl(origin, createShare(db, { filePath: render.video_path, postId: post.id }), render.video_path);
  }
  let session = parseJson(post.upload_session_json, {});
  const reelCover = await openReelCover({ db, secrets, settings, cover, postId: post.id, tunnel, made: isDirect(session), log });
  try {
    const reel = (videoUrl, access = { token: t.access_token, userId: t.user_id, version }) => instagramPublish({
      ...access, filePath: render.video_path, settings, publicUrl: videoUrl, coverUrl: reelCover.url(),
      meta: { caption: pkg.platforms.instagram.caption, isAiGenerated: pkg.platforms.instagram.isAiGenerated, trial: trialOf(post) },
      // The first link try follows a failed container creation, so nothing was saved in between. The automatic second
      // try follows a container that ended in ERROR: it starts clean (`send`), never resuming that dead container.
      state: session,
      onState: async (s) => { heartbeat(); session = s; saveSession(s); log(`Instagram: ${s.mediaId ? 'published' : s.sendingAt ? 'publishing' : s.uploaded ? 'uploaded, processing' : 'container created'}`); },
      shouldAbort: abortCheck(db),
    });
    // A picture Instagram could not fetch from the Page: nothing was made, so the same way is asked once more with a link.
    const send = async (videoUrl, attempt, access) => {
      if (attempt > 1) {
        session = {};
        await reelCover.byLink();
      }
      return reel(videoUrl, access).catch(async (err) => {
        if (!reelCover.isPagePhoto() || session.containerId || !pictureNotTaken(err)) throw err;
        log('Instagram could not fetch the cover from your Facebook Page: giving it through a link instead');
        await reelCover.byLink();
        return reel(videoUrl, access);
      });
    };
    const keep = async (s) => { session = s; saveSession(s); };
    const forget = async (s = null) => {
      session = s ?? {};
      setPost(db, post.id, { upload_session_json: s && JSON.stringify(s) });
      await reelCover.byLink();
    };
    const direct = await directFirst({ db, secrets, settings, trial: trialOf(post), session, send: (access) => send(null, 1, access), current: () => session, keep, forget, log });
    // a link named on this PC goes as it is; otherwise the upload, and the temporary link if Instagram asks for one
    const result = direct ?? (publicUrl ? await send(publicUrl)
      : await instagramWithVideoLink({ db, postId: post.id, filePath: render.video_path, tunnel, log, shouldAbort: abortCheck(db), publish: (url, attempt) => { if (url) log('Instagram asked for a public link to the video: sending it through the temporary link'); return send(url, attempt); } }));
    return { remoteId: result.mediaId, containerId: result.state.containerId, url: result.permalink, state: 'published', note: instagramPublishNote({ configIssue: result.configIssue, coverNote: reelCover.note() }) };
  } finally {
    try {
      revokeShares(db, post.id); // every link made for this post (video, cover) ends with the publish step
    } finally {
      await reelCover.release(); // …and so does a temporary link or a Page photo made for the cover, whatever happens
    }
  }
}

/**
 * The note kept on a published Instagram post (shown with it): Instagram's config_issue first (a reel published without its
 * caption has no comment-to-DM keyword), then the cover note. null when there is nothing to say.
 */
export const instagramPublishNote = ({ configIssue = null, coverNote = null } = {}) => [configIssueNote(configIssue), coverNote].filter(Boolean).join(' ') || null;

/**
 * A Facebook Reel on the Page: the approved video with the approved Instagram caption (it carries the hook, the
 * sources, any AI disclosure and the hashtags), then his chosen cover on it. Facebook takes Reels of 3–90 seconds.
 */
async function publishFacebook({ db, secrets, settings, post, pkg, render, cover, saveSession, log, heartbeat }) {
  const account = getAccount(db, 'facebook');
  if (!account.scopes.includes(FACEBOOK_PUBLISH_SCOPE)) {
    throw new MissingRequirementError('The Facebook Page token has no permission to post', 'Paste a new token in Publishing → Facebook (with pages_manage_posts).');
  }
  const t = await facebookToken({ secrets });
  // A video longer than a Facebook Reel goes as its Facebook version (made after the render).
  const fb = render.duration_s > REEL_MAX_SECONDS ? parseJson(render.timings_json, {}).fbVersion ?? null : null;
  // no folder (a restore cleared one that pointed to another computer): the Facebook version counts as not made
  const fbFile = fb && typeof render.dir === 'string' && render.dir ? path.join(render.dir, FB_FILE) : null;
  if (render.duration_s > REEL_MAX_SECONDS && !(fbFile && fs.existsSync(fbFile))) throw new MissingRequirementError(`This video is ${Math.round(render.duration_s)} s, longer than a Facebook Reel (${REEL_MAX_SECONDS} s), and its Facebook version is not made yet`, publisherFbHint);
  // A needsReview cut (caption-derived timings or manual trigger) must be confirmed before publishing.
  publishFacebookGuard({ fb, fileExists: Boolean(fbFile && fs.existsSync(fbFile)) });
  const version = settings.publishing.facebook.graphVersion;
  const result = await facebookPublishReel({
    token: t.page_token, pageId: t.page_id, version, filePath: fbFile ?? render.video_path,
    description: pkg.platforms.instagram.caption, durationSec: fb ? fb.seconds : render.duration_s ?? null,
    // The Meta "AI info" label is one decision for both Meta apps: unlabelled realistic AI (his cloned voice) is kept
    // out of Facebook and Instagram recommendations since 2 Dec 2026.
    isAiGenerated: pkg.platforms.instagram.isAiGenerated,
    state: parseJson(post.upload_session_json, {}),
    onState: async (s) => { heartbeat(); saveSession(s); log(`Facebook: ${s.finished ? 'published, processing' : s.uploaded ? 'uploaded' : 'upload started'}`); },
    shouldAbort: abortCheck(db),
  });
  // The cover never stops the video: the Reel is out, and a cover Facebook refuses is a note.
  const thumb = await facebookCoverStep({ cover, session: result.state, setCover: (file) => facebookSetReelCover({ token: t.page_token, version, videoId: result.videoId, file }), log });
  if (thumb.session !== result.state) saveSession(thumb.session);
  return { remoteId: result.videoId, url: result.permalink, state: 'published', note: thumb.note };
}

/**
 * Record what actually happened on the platform. Only a public post counts as published:
 * a YouTube upload held for publishAt is "scheduled_remote" (verified later) and an upload
 * kept private by YouTube is "uploaded_private".
 */
export function applyOutcome(db, settings, post, pkg, state, { note = null, publishAt = null, url = null } = {}) {
  const now = nowIso();
  if (state === 'published') {
    const at = post.published_at ?? now;
    setPost(db, post.id, { state, published_at: at, recovery_hint: note, ...(url ? { remote_url: url } : {}) });
    moveContent(db, post.content_id, 'published', `Published on ${post.platform}`);
    if (!db.get('SELECT id FROM topic_history WHERE content_id = ?', post.content_id)) {
      db.run('INSERT INTO topic_history (id, topic_id, content_id, title, keywords_json, angle, covered_at) VALUES (?, ?, ?, ?, ?, ?, ?)', newId('th'), getItem(db, post.content_id).topic_id, post.content_id, pkg.topic.title, JSON.stringify(keywords(`${pkg.topic.title} ${pkg.topic.question}`)), pkg.hooks[pkg.recommendedHook].angle, at);
    }
    scheduleSnapshots(db, settings, post.id, at);
    // Auto-enable the Comment → DM rule for this item if configured.
    // A hook failure must never break the publish: the post is already live.
    if (post.platform === 'instagram') {
      try { maybeAutoEnableRule(db, settings, post.content_id); } catch (err) { db.audit('system', 'keyword_dm.auto_on_failed', post.content_id, { error: String(err?.message ?? err).slice(0, 200) }); }
    }
  } else if (state === 'scheduled_remote' || state === 'processing_remote') {
    setPost(db, post.id, { state, published_at: null, recovery_hint: note, ...(url ? { remote_url: url } : {}) });
    moveContent(db, post.content_id, 'scheduled', note);
    enqueue(db, { type: 'publish.verify', payload: { postId: post.id }, runAfter: new Date(new Date(publishAt ?? now).getTime() + (publishAt ? 10 : 2) * 60_000).toISOString(), maxAttempts: RECONCILE_MAX_ATTEMPTS, idempotencyKey: `verify:${post.id}:${publishAt ?? now}` });
  } else {
    setPost(db, post.id, { state, published_at: null, recovery_hint: note, ...(url ? { remote_url: url } : {}) });
    moveContent(db, post.content_id, state === 'failed' ? 'failed' : 'approved', note);
  }
}

/** After a YouTube publishAt time: confirm the video really went public before calling it published. */
export async function verifyScheduledPost({ db, secrets, settings, postId, log = () => {} }) {
  const post = db.get('SELECT * FROM posts WHERE id = ?', postId);
  if (!post || !['scheduled_remote', 'processing_remote', 'uploaded_private', 'uploaded_unlisted', 'needs_reconciliation'].includes(post.state) || post.platform !== 'youtube') return { skipped: post?.state ?? 'missing' };
  const session = readSession(post.upload_session_json);
  const pkg = getVersion(db, post.version_id).package;
  const st = await youtubeVideoStatus({ accessToken: await youtubeAccessToken({ db, secrets }), videoId: post.remote_id });
  const result = youtubeOutcome(st, { requestedPublishAt: session?.publishAt });
  // With an unreadable record (left as it is) the checks cannot be counted: one unconfirmed answer already waits for him.
  const checks = session ? (session.processingChecks ?? 0) + 1 : 12;
  if (result.state === 'processing_remote' && checks >= 12) {
    result.state = 'needs_reconciliation';
    result.note = 'YouTube processing is still unconfirmed after repeated checks. Use Check platform later; do not upload another copy.';
  }
  if (session) db.run('UPDATE posts SET upload_session_json = ? WHERE id = ?', JSON.stringify({ ...session, processingChecks: result.state === 'processing_remote' ? checks : 0 }), postId);
  applyOutcome(db, settings, { ...post, published_at: result.state === 'published' ? st.publishedAt ?? nowIso() : null }, pkg, result.state, result);
  log(`YouTube confirmed ${result.state}: ${post.remote_url}`);
  return { state: result.state };
}

/**
 * What a search by title or caption may take for this post: made after its first publish attempt began, and not
 * already another post's (18 Oct 2026: 104 shared yesterday's caption and was linked to yesterday's Reels). The
 * attempt row is written before any platform call, so a post without one never reached a platform; its own
 * creation is the bound then, which still never takes an older post.
 */
const lookupFor = (db, post) => {
  const others = db.all('SELECT remote_id, remote_url FROM posts WHERE platform = ? AND id != ? AND remote_id IS NOT NULL', post.platform, post.id);
  return {
    sinceIso: db.get('SELECT MIN(started_at) AS at FROM publish_attempts WHERE post_id = ?', post.id)?.at ?? post.created_at ?? null,
    // The code in the link too: on graph.facebook.com the same Reel has another id than with the Instagram Login token.
    exclude: new Set(others.flatMap((r) => [String(r.remote_id), shortcodeOf({ permalink: r.remote_url })]).filter(Boolean)),
  };
};

const adoptedNote = (platform) => `This video was already on ${PLATFORM_NAMES[platform]} from the earlier try, so it was not uploaded again. A new cover or Trial Reel choice is not on that post: change it on ${PLATFORM_NAMES[platform]} if you need to.`;

/**
 * The publish step's look at session.earlier. Returns the result to record when the earlier upload is on the platform,
 * or null when there is none or the platform says it was not published (it is forgotten: a new upload may start).
 * Anything else, a failed check included, throws "uncertain": reconciliation asks again and ends in the manual check.
 */
async function settleEarlierUpload({ db, secrets, settings, post, pkg, log }) {
  const earlier = parseJson(post.upload_session_json, null)?.earlier;
  if (!earlier) return null;
  const doubt = (why) => new IntegrationError(`Not uploaded again: ${why}.`.slice(0, 400), { details: { uncertain: true } });
  const verdict = await checkEarlierUpload({ platform: post.platform, db, secrets, settings, earlier, caption: pkg.platforms.instagram?.caption, lookup: lookupFor(db, post) })
    .catch((err) => { throw doubt(`the earlier upload could not be checked (${err.message})`); });
  if (verdict.found) {
    setPost(db, post.id, { upload_session_json: JSON.stringify(adoptedProgress(post.platform, earlier, verdict.found)) });
    return { ...verdict.found, containerId: earlier.containerId, state: 'published', note: adoptedNote(post.platform) };
  }
  if (!verdict.notPublished) throw doubt(verdict.unsure);
  setPost(db, post.id, { upload_session_json: null });
  log(`${post.platform}: the earlier upload was not published, so a new upload starts`);
  return null;
}

/** Main publish step (job handler). Every gate is re-checked here, at execution time. */
/** `tunnel`: the temporary public link (src/publishing/quick-tunnel.js) for his chosen Instagram cover when no tunnel is named. */
export async function publishPost({ db, secrets, settings, postId, job, log = () => {}, heartbeat = () => {}, tunnel = null, adapters = null }) {
  const ops = getOps(db);
  if (ops.emergencyStop) throw new PausedError('Emergency stop is ON — nothing will be published', 'Turn it off in Operations; paused posts resume automatically.');
  if (ops.paused.publishing) throw new PausedError('Publishing is paused', 'Resume publishing in Operations.');
  if (settings.publishing.mode === 'export_only') throw new MissingRequirementError('Publishing mode is "Export only"', 'Change the mode in Setup → Publishing.');
  const post = db.get('SELECT * FROM posts WHERE id = ?', postId);
  if (!post) throw notFound('Post');
  const fbSkip = facebookSkip(db, post);
  if (fbSkip) return skipFacebookSlot(db, post, fbSkip, log);
  // Nothing of this video is sent while another post of it is on that platform or may be: asked before the claim and any
  // platform call (nothing awaits in between), and again just before the upload.
  if (['scheduled', 'pending'].includes(post.state) && heldForOtherPost(db, post, { log })) return { refused: true };
  const claimed = Number(db.run("UPDATE posts SET state = 'uploading', attempts = attempts + 1, updated_at = ? WHERE id = ? AND state IN ('scheduled', 'pending')", nowIso(), postId).changes ?? 0);
  if (!claimed) return { skipped: `post is already ${db.get('SELECT state FROM posts WHERE id = ?', postId).state}` };
  const attemptNo = post.attempts + 1;
  db.run('INSERT INTO publish_attempts (post_id, attempt_no, started_at) VALUES (?, ?, ?)', postId, attemptNo, nowIso());
  const finishAttempt = (outcome, error = null, details = null) =>
    db.run('UPDATE publish_attempts SET finished_at = ?, outcome = ?, error = ?, details_json = ? WHERE post_id = ? AND attempt_no = ?', nowIso(), outcome, error, details ? JSON.stringify(details) : null, postId, attemptNo);
  // One transaction: the post never waits for a reconciliation that was not queued.
  const askPlatform = (why) => db.tx(() => {
    setPost(db, postId, { state: 'needs_reconciliation', last_error: why, recovery_hint: 'Checking the platform for this upload before any retry.' });
    finishAttempt('uncertain', why);
    enqueue(db, { type: 'publish.reconcile', payload: { postId }, runAfter: new Date(Date.now() + 60_000).toISOString(), maxAttempts: RECONCILE_MAX_ATTEMPTS, idempotencyKey: `reconcile:${postId}:${attemptNo}` });
    return { reconciling: true };
  });

  try {
    // Before anything is sent: a nearly full disk waits and tries again (the retry path below), never fails half-way.
    // A post that only goes on with an upload already started needs no new room: its progress is already saved.
    const saved = readSession(post.upload_session_json);
    if (saved && !Object.keys(saved).some((k) => k !== 'directRuns')) assertDiskSpace(paths.data, { minBytes: PUBLISH_MIN_FREE_BYTES, hint: PUBLISH_DISK_HINT, retryable: true });
    if (!saved) {
      const { hint, needsManualCheck: manual } = holdUnreadable(db, post);
      finishAttempt('held', hint);
      log(hint, null, 'warn');
      return { reconciling: true, needsManualCheck: manual };
    }
    const late = lateDecision(settings, post.scheduled_at);
    if (!late.publish && mayBeLive(saved)) return askPlatform('The slot passed after an earlier try that may have made this Reel live: Instagram is asked first.');
    if (!late.publish) {
      // The cause on record (miss-reason.js): a retry's own error, a sleep, a job in the way, a revoked approval.
      const { code: missCode, text: why } = missReason(db, { job, post });
      const msg = `Missed its slot by ${Math.round(late.lateMinutes)} min ${why}. Policy "${late.policy}": not published automatically.`;
      setPost(db, postId, { state: 'missed', last_error: msg, recovery_hint: 'Reschedule it or publish now from the Studio.' });
      finishAttempt('missed', msg, { missReason: missCode });
      moveContent(db, post.content_id, 'approved', msg);
      log(msg, null, 'warn');
      return { missed: true };
    }
    if (late.late) log(`late by ${Math.round(late.lateMinutes)} min — publishing under "publish_if_within_window"`, null, 'warn');

    // Defence-in-depth: if the content item was cancelled before this claim, end the post cleanly rather than
    // uploading (checked again after the last wait, just before anything is sent: see stoppedBeforeUpload below).
    if (stoppedBeforeUpload(db, post, null, { finishAttempt, log })) return { cancelled: true };

    const approval = db.get('SELECT * FROM approvals WHERE id = ?', post.approval_id);
    if (!approval || approval.revoked_at || approval.version_id !== post.version_id) throw new AppError('approval_invalid', approvalInvalidMessage(db, post, approval), { hint: 'Review and approve the current version, then publish it.' });
    const render = db.get('SELECT * FROM renders WHERE id = ?', approval.render_id);
    if (!render) throw conflict('The approved render is missing', 'Render and review this version again.');
    const version = await verifyIntegrity(db, approval.version_id, render);
    if (version.content_hash !== approval.content_hash || render.video_sha256 !== approval.video_sha256) throw new AppError('approval_mismatch', 'Content differs from what was approved', { hint: 'Review again.' });
    // The cover goes out as approved: chosen, checked and hashed now, and only this one is sent below.
    const cover = chosenCover(render);
    const coverSha = cover ? await sha256File(cover.file) : null;
    if (coverSha !== (approval.cover_sha256 ?? null)) {
      const msg = 'Held: the cover was changed after approval.';
      db.tx(() => {
        db.run("UPDATE approvals SET revoked_at = ?, revoked_reason = 'cover changed after approval' WHERE id = ?", nowIso(), approval.id);
        db.run('UPDATE content_items SET approved_version_id = NULL WHERE id = ?', post.content_id);
        setPost(db, postId, { state: 'held_for_review', last_error: msg, recovery_hint: 'Look at the cover in Studio, then approve again (no new render is needed).' });
        finishAttempt('held', msg);
        moveContent(db, post.content_id, 'review_required', msg);
      });
      return { held: true };
    }
    const pkg = version.package;
    const current = getItem(db, post.content_id);
    if (activeApproval(db, post.content_id)?.id !== approval.id || current.current_version_id !== post.version_id) throw conflict('The approval changed during verification', 'Review the current version again.');
    const qc = latestQc(db, post.version_id);
    const acknowledged = parseJson(approval.acknowledged_json, []);
    const overrides = parseJson(approval.overrides_json, []);
    if (!qc || qc.render_id !== render.id || !qcCleared(qc, { acknowledged, overrides }).ok) {
      const msg = 'Held: the latest quality checks are missing, failed or need a new acknowledgement.';
      db.tx(() => {
        db.run("UPDATE approvals SET revoked_at = ?, revoked_reason = 'quality checks changed before publishing' WHERE id = ?", nowIso(), approval.id);
        db.run('UPDATE content_items SET approved_version_id = NULL WHERE id = ?', post.content_id);
        setPost(db, postId, { state: 'held_for_review', last_error: msg, recovery_hint: 'Run QC, review the current render and approve it again.' });
        finishAttempt('held', msg);
        moveContent(db, post.content_id, 'review_required', msg);
      });
      return { held: true };
    }

    if (pkg.timeSensitive) {
      const ids = pkg.sources.map((s) => s.evidenceId).filter(Boolean);
      const r = await recheckEvidence(db, ids);
      if (r.removed.length || r.changed.length || r.unverifiable.length || !ids.length || pkg.sources.some((s) => !s.evidenceId)) {
        const msg = `Held: ${r.removed.length} source(s) removed, ${r.changed.length} changed and ${r.unverifiable.length} unverifiable. Time-sensitive posts require captured sources that can be rechecked.`;
        db.run("UPDATE approvals SET revoked_at = ?, revoked_reason = 'sources changed before publishing' WHERE id = ?", nowIso(), approval.id);
        db.run('UPDATE content_items SET approved_version_id = NULL WHERE id = ?', post.content_id);
        setPost(db, postId, { state: 'held_for_review', last_error: msg, recovery_hint: 'Re-read the sources, update the script if needed, re-render and approve again.' });
        finishAttempt('held', msg, r);
        moveContent(db, post.content_id, 'review_required', msg);
        return { held: true };
      }
    }

    if (post.mode === 'auto') {
      const auto = settings.publishing.auto;
      if (!auto.enabled || settings.publishing.mode !== 'auto') throw new AppError('auto_disabled', 'Automatic publishing is no longer enabled', { hint: 'Publish manually from the Studio.' });
      // Accepted private/unlisted/scheduled uploads also consume the automation limit.
      // Their public timestamp is deliberately null; count the persisted upload attempts.
      const today = db.get(`SELECT COUNT(DISTINCT a.post_id) AS n FROM publish_attempts a JOIN posts p ON p.id = a.post_id
        WHERE p.mode = 'auto' AND a.outcome IN ('published', 'uploaded_private', 'uploaded_unlisted', 'scheduled_remote', 'processing_remote')
        AND a.finished_at >= ?`, new Date(Date.now() - 24 * 3600_000).toISOString()).n;
      if (today >= auto.maxPerDay) throw new PausedError(`Auto-publish limit reached (${auto.maxPerDay} in 24 h)`, 'It will resume tomorrow, or publish it manually.');
    }

    // An upload kept from an earlier try is looked up first; one that is on the platform is recorded, nothing is sent.
    const adopted = await settleEarlierUpload({ db, secrets, settings, post, pkg, log });

    // The last moment before anything leaves this laptop: the checks above can take a while, and a Cancel (or a
    // revoked approval) pressed meanwhile must still stop it here. Nothing awaits between this check and the upload.
    if (!adopted && stoppedBeforeUpload(db, post, approval.id, { finishAttempt, log })) return { cancelled: true };
    // W0.5: the switch may have been turned off while the checks above ran. An upload kept from an earlier try is not stopped.
    const fbOff = adopted ? null : facebookOffNow(db, post);
    if (fbOff) return skipFacebookSlot(db, post, fbOff, log, finishAttempt);
    if (!adopted && heldForOtherPost(db, post, { finishAttempt, log })) return { refused: true };
    moveContent(db, post.content_id, 'uploading', `Publishing to ${post.platform}`);
    const saveSession = (s) => db.run('UPDATE posts SET upload_session_json = ?, updated_at = ? WHERE id = ?', JSON.stringify(s), nowIso(), postId);
    const fresh = db.get('SELECT * FROM posts WHERE id = ?', postId);
    const args = { db, secrets, settings, post: fresh, pkg, render, cover, saveSession, log, heartbeat, tunnel };
    // `adapters`: the tests' stand-in for the platform clients.
    const publishOn = (adapters ?? { youtube: publishYoutube, instagram: publishInstagram, facebook: publishFacebook })[post.platform];
    if (!publishOn) throw invalid(`Unknown platform ${post.platform}`);
    const result = adopted ?? await publishOn(args);

    setPost(db, postId, { remote_id: result.remoteId, remote_container_id: result.containerId ?? null, remote_url: result.url, last_error: null });
    finishAttempt(result.state, null, { url: result.url });
    applyOutcome(db, settings, { ...post, remote_id: result.remoteId }, pkg, result.state, { note: result.note, publishAt: result.publishAt });
    log(`${post.platform}: ${result.state} → ${result.url}`);
    return { state: result.state, url: result.url };
  } catch (err) {
    const willRetry = err.retryable && job && job.attempts < job.max_attempts && !err.details?.uncertain;
    if (err.paused || err.code === 'publishing_stopped') {
      setPost(db, postId, { state: 'scheduled', last_error: err.message });
      finishAttempt('paused', err.message);
      if (!err.paused) throw new PausedError(err.message, 'Resume publishing in Operations; the upload continues where it stopped.');
      throw err;
    }
    if (err.details?.notSent) {
      // Nothing reached the platform (offline, the address could not be looked up): tried again soon, as long as the
      // slot's grace lasts; the try after that applies the missed-slot policy above, so it is never posted hours late
      // without him.
      const retryAt = new Date(Date.now() + offlineRetryMs(attemptNo)).toISOString();
      // One transaction: the post is never back to "scheduled" without the job that tries it again.
      db.tx(() => {
        setPost(db, postId, { state: 'scheduled', last_error: `${err.message} (offline; trying again at ${retryAt.slice(11, 16)} UTC)`, recovery_hint: 'Nothing reached the platform. The app tries again while the slot\'s grace minutes last, then follows the missed-slot policy.' });
        finishAttempt('offline', err.message);
        const live = db.get("SELECT COUNT(*) AS n FROM posts WHERE content_id = ? AND state = 'published'", post.content_id).n;
        moveContent(db, post.content_id, live ? 'published' : 'scheduled', `Offline while publishing to ${post.platform}: trying again`);
        enqueue(db, { type: 'publish.post', payload: { postId }, runAfter: retryAt, maxAttempts: 4, priority: 10, idempotencyKey: `publish:${postId}:offline:${attemptNo}` });
      });
      log(`${post.platform}: offline (${err.message}); trying again at ${retryAt}`, null, 'warn');
      return { offline: true, retryAt };
    }
    if (err.details?.uncertain) return askPlatform(err.message);
    // A Trial Reel Instagram refused for this account: remember it so the publish dialog stops
    // offering Trial Reel. Only for the trialRefused detail — rate-limit, token and network
    // errors are not a sign that the account is permanently ineligible. A refused post is never
    // retried as a normal Reel automatically (retryable is false, so willRetry is false above).
    if (err.details?.trialRefused && post.platform === 'instagram') {
      try { recordTrialReelIneligible(db); } catch (flagErr) { log(`[warn] Could not record Trial Reel ineligibility for post ${postId}: ${flagErr.message}`); }
    }
    // Meta's code and subcode (and the container status) are kept with the attempt and logged: a 190 alone is not a dead token.
    const failure = failureDetails(err);
    if (failure.meta) log(`${post.platform}: Meta code ${failure.meta.code}/${failure.meta.subcode ?? 'none'}`, null, 'warn');
    if (willRetry) {
      // The generic queue must not replay an ambiguous external side effect. This handler
      // already separated uncertain/notSent outcomes above, so it owns this known retry.
      // Save the waiting state and its follow-up together: a crash cannot strand the post.
      const remaining = job.max_attempts - job.attempts;
      const now = Date.now();
      const retryAfter = Number(err.details?.retryAfterSec);
      // Ignore malformed hints instead of throwing while handling the original error.
      // Four-digit ISO years also retain the queue's chronological string ordering.
      const providerWaitMs = Number.isFinite(retryAfter) && retryAfter > 0 && retryAfter <= (Date.UTC(9999, 11, 31) - now) / 1000
        ? retryAfter * 1000 : 0;
      const waitMs = Math.max(backoffMs(attemptNo), providerWaitMs);
      const retryAt = new Date(now + waitMs).toISOString();
      let next;
      db.tx(() => {
        // A container refused before any publish request can never go live: the later try starts fresh, never resuming it.
        const dead = deadBeforePublish(db, postId, err);
        setPost(db, postId, { state: 'scheduled', last_error: `${err.message} (retrying)`, recovery_hint: dead ? `Trying again with a fresh upload at ${retryAt}.` : `Saved progress resumes at ${retryAt}.`, ...(dead ? { upload_session_json: null } : {}) });
        finishAttempt('retry', err.message, failure);
        const live = db.get("SELECT COUNT(*) AS n FROM posts WHERE content_id = ? AND state = 'published'", post.content_id).n;
        moveContent(db, post.content_id, live ? 'published' : 'scheduled', `Waiting to retry ${post.platform}: ${err.message.slice(0, 120)}`);
        next = enqueue(db, { type: 'publish.post', payload: { postId, retryOfJobId: job.id }, runAfter: retryAt, maxAttempts: remaining,
          priority: 10, idempotencyKey: `publish:${postId}:retry:${attemptNo}` });
        const marked = db.run("UPDATE jobs SET result_json = ?, updated_at = ? WHERE id = ? AND type = 'publish.post' AND status = 'running'",
          JSON.stringify({ publishRetryHandoff: { version: 1, postId, attemptNo, nextJobId: next.id } }), nowIso(), job.id);
        if (Number(marked.changes) !== 1) throw conflict('The publishing job changed before its retry was saved', 'Check the post and job history before resuming.');
      });
      log(`${post.platform}: waiting to retry at ${retryAt}`, null, 'warn');
      return { retrying: true, retryAt, jobId: next.id };
    } else {
      setPost(db, postId, { state: 'failed', last_error: err.message, recovery_hint: err.hint ?? 'See the job history; fix the cause and press Retry.', ...(deadBeforePublish(db, postId, err) ? { upload_session_json: null } : {}) });
      finishAttempt('failed', err.message, failure);
      const live = db.get("SELECT COUNT(*) AS n FROM posts WHERE content_id = ? AND state = 'published'", post.content_id).n;
      moveContent(db, post.content_id, live ? 'published' : 'failed', `Publishing to ${post.platform} failed: ${err.message.slice(0, 120)}`);
    }
    throw err;
  }
}

/**
 * After a check queues a post for a time still ahead: the video reads scheduled (published while another post of it is
 * live). Only a post of its active approval counts: the job of any other is refused when its time comes.
 */
function followPlannedPost(db, post, reason) {
  if (activeApproval(db, post.content_id)?.id !== post.approval_id) return;
  const live = db.get("SELECT 1 AS live FROM posts WHERE content_id = ? AND state = 'published' LIMIT 1", post.content_id);
  moveContent(db, post.content_id, live ? 'published' : 'scheduled', reason);
}

/**
 * Reconciliation found nothing on the platform, so publishing again cannot make a duplicate. A post whose time is still
 * ahead is queued for that time. Within the slot's grace (or the late window under "publish_if_within_window") it is
 * published again straight away, as the slot would have; later it is missed and waits for him (Reschedule / Publish
 * now), like any missed slot.
 */
export function nothingOnPlatform({ db, settings, post, why, log = () => {}, now = Date.now() }) {
  const late = lateDecision(settings, post.scheduled_at, now);
  if (late.publish) {
    const ahead = new Date(post.scheduled_at).getTime() > now;
    const msg = `${why} Nothing is on the platform, so it is published ${ahead ? 'at its planned time' : 'again now'} (no duplicate possible).`;
    // One transaction, and one job per publish attempt: a reconciliation run again after a crash finds the same job.
    db.tx(() => {
      const { directRuns } = readSession(post.upload_session_json) ?? {}; // outlives the look-up: see directFirst
      setPost(db, post.id, { state: 'scheduled', upload_session_json: directRuns ? JSON.stringify({ directRuns }) : null, last_error: null, recovery_hint: msg });
      enqueue(db, { type: 'publish.post', payload: { postId: post.id }, runAfter: ahead ? post.scheduled_at : null, maxAttempts: 4, priority: 10, idempotencyKey: `publish:${post.id}:nothing-found:${post.attempts}`, allowRepeat: true });
      if (ahead) followPlannedPost(db, post, msg);
    });
    log(msg);
    return { state: 'scheduled', resumed: true };
  }
  const msg = `${why} It missed its slot by ${Math.round(late.lateMinutes)} min; policy "${late.policy}": not published automatically.`;
  setPost(db, post.id, { state: 'missed', upload_session_json: null, last_error: msg, recovery_hint: 'Nothing was found on the platform, so publishing it later cannot make a duplicate: reschedule it or publish now from the Studio.' });
  log(msg, null, 'warn');
  return { state: 'missed', safeToRetry: true };
}

/**
 * After a crash or ambiguous response: find out what actually happened on the platform.
 * lookOnly (his "Check the platform" button): only look and record what is found. When nothing is on the platform, or an upload could be
 * resumed, the post stays as it is with a hint, and no publish job is queued: he decides with Try again.
 */
export async function reconcilePost({ db, secrets, settings, postId, log = () => {}, lookOnly = false }) {
  const post = db.get('SELECT * FROM posts WHERE id = ?', postId);
  if (!post) throw notFound('Post');
  // An upload in progress is its own job's to finish: a reconciliation never resets it.
  if (['published', 'cancelled', 'uploading'].includes(post.state)) return { state: post.state };
  // Nor is one whose publish job waits (his Retry or new time, a try again after being offline): that job owns it. A
  // scheduled post with no such job lost it in a crash, and is looked up here.
  if (['scheduled', 'pending'].includes(post.state) && publishJobWaiting(db, postId)) return { state: post.state };
  if (post.platform === 'youtube' && post.remote_id && ['uploaded_private', 'uploaded_unlisted', 'scheduled_remote', 'processing_remote', 'needs_reconciliation'].includes(post.state)) return verifyScheduledPost({ db, secrets, settings, postId, log });
  const session = readSession(post.upload_session_json);
  if (!session) {
    const { hint, needsManualCheck: manual } = holdUnreadable(db, post);
    log(hint, null, 'warn');
    return { state: 'needs_reconciliation', needsManualCheck: manual };
  }
  const pkg = getVersion(db, post.version_id).package;
  const lookup = lookupFor(db, post);
  const markPublished = (remoteId, url, outcome = { state: 'published' }) => {
    const { state } = outcome;
    setPost(db, postId, { remote_id: remoteId, remote_url: url, last_error: null });
    const note = outcome.note ?? 'Recovered by reconciliation — no duplicate was created.';
    applyOutcome(db, settings, { ...post, remote_id: remoteId }, pkg, state, { ...outcome, note, url });
    log(`reconciled: ${post.platform} post exists (${url}) → ${state}`);
    return { state, url };
  };
  const youtubeState = (st) => youtubeOutcome(st, { requestedPublishAt: session.publishAt });
  const resume = (why) => {
    if (lookOnly) return waitForHim(`${why} Nothing was sent now. Press Try again if you want it to go on.`, { resumable: true });
    // Its publish request went out before and is still not answered clearly: each resume may send it again, so they are counted.
    const tries = mayBeLive(session) ? (session.tries ?? 1) + 1 : null;
    if (tries > UNCLEAR_TRIES) {
      const hint = `The app tried to publish this Reel three times and Instagram never clearly confirmed it, so the app stopped: nothing more is sent by itself. ${waysOut('Instagram', 'Reel')}`;
      waitForOwner(hint);
      log(hint, null, 'warn');
      return { state: 'needs_reconciliation', needsManualCheck: true };
    }
    // A time still ahead is kept: the upload goes on then, not now.
    const ahead = new Date(post.scheduled_at).getTime() > Date.now();
    // Asked because its slot passed (see publishPost): not live, so it is a missed slot like any other.
    if (mayBeLive(session) && !lateDecision(settings, post.scheduled_at).publish) {
      const msg = 'It missed its slot, and it is not on Instagram: not published automatically.';
      setPost(db, postId, { state: 'missed', last_error: msg, recovery_hint: 'Reschedule it or publish now from the Studio: it goes on with the same upload, so there is no second one.' });
      settleVideoState(db, post.content_id, msg);
      log(msg, null, 'warn');
      return { state: 'missed' };
    }
    const hint = ahead ? `${why} It goes on at its planned time.` : why;
    // It goes on by itself, so it no longer waits for his check: an old mark would offer him Try again after the next lost answer.
    const { needsManualCheck: waited, ...goesOn } = session ?? {};
    // One transaction, and one job per publish attempt (a reconciliation run again after a crash finds the same job).
    db.tx(() => {
      setPost(db, postId, { state: 'scheduled', scheduled_at: ahead ? post.scheduled_at : nowIso(), last_error: null, recovery_hint: hint, ...(tries || waited ? { upload_session_json: JSON.stringify({ ...goesOn, ...(tries ? { tries } : {}) }) } : {}) });
      enqueue(db, { type: 'publish.post', payload: { postId }, runAfter: ahead ? post.scheduled_at : null, maxAttempts: 4, priority: 10, idempotencyKey: `publish:${postId}:resume:${post.attempts}`, allowRepeat: true });
      if (ahead) followPlannedPost(db, post, hint);
    });
    log(hint);
    return { resumed: true };
  };
  // Look only: no state change, no job; the hint tells him what the look found.
  const waitForHim = (hint, extra) => {
    setPost(db, postId, { recovery_hint: hint });
    log(hint);
    return { state: post.state, lookOnly: true, ...extra };
  };
  const safeToRetry = (why) => (lookOnly
    ? waitForHim(`${why} Nothing was sent now. Press Try again if you want to send it.`, { safeToRetry: true })
    : nothingOnPlatform({ db, settings, post, why, log }));
  // The manual check: needsManualCheck opens his two ways out (paste the link as a post he made himself, or Retry).
  // The old error goes: the page would show its own advice for it (a network one says "press Retry").
  const waitForOwner = (hint) => setPost(db, postId, { state: 'needs_reconciliation', last_error: null, recovery_hint: hint, upload_session_json: JSON.stringify({ ...session, needsManualCheck: true }) });

  // An earlier upload not looked up yet: the saved progress has no ids of its own, so the rules below would take it
  // for "nothing on the platform".
  if (session.earlier) {
    const name = PLATFORM_NAMES[post.platform];
    const hint = `The app did not upload this video again, because the earlier upload could not be confirmed on ${name}. ${waysOut(name)}`;
    const verdict = await checkEarlierUpload({ platform: post.platform, db, secrets, settings, earlier: session.earlier, caption: pkg.platforms.instagram?.caption, lookup })
      .catch((err) => { waitForOwner(hint); throw err; }); // the job still fails (and retries): a later check can settle it
    if (verdict.found) {
      setPost(db, postId, { upload_session_json: JSON.stringify(adoptedProgress(post.platform, session.earlier, verdict.found)) });
      return markPublished(verdict.found.remoteId, verdict.found.url, { state: 'published', note: adoptedNote(post.platform) });
    }
    if (verdict.notPublished) return safeToRetry('Reconciliation: the earlier upload was not published.');
    waitForOwner(hint);
    log(`${name}: ${verdict.unsure} — needs manual check`, null, 'warn');
    return { state: 'needs_reconciliation', needsManualCheck: true };
  }

  if (post.platform === 'youtube') {
    const accessToken = await youtubeAccessToken({ db, secrets });
    if (session.videoId) {
      const st = await youtubeVideoStatus({ accessToken, videoId: session.videoId });
      return markPublished(session.videoId, `https://www.youtube.com/shorts/${session.videoId}`, youtubeState(st));
    }
    if (session.uri) {
      // A server error or no answer is thrown (the job asks again): it must never read as "not on the channel", which
      // would send the video a second time.
      const at = await queryOffset(session.uri, session.size, { timeoutMs: 20_000 })
        .catch((err) => { if (err.retryable) throw err; return null; }); // a refusal that will not change: search the channel
      if (at?.done) {
        const st = await youtubeVideoStatus({ accessToken, videoId: at.video.id });
        return markPublished(at.video.id, `https://www.youtube.com/shorts/${at.video.id}`, youtubeState(st));
      }
      if (at && !at.expired) return resume('Upload session still open — resuming the upload where it stopped.');
    }
    const found = await youtubeFindRecentUpload({ db, accessToken, title: pkg.platforms.youtube.title, ...lookup });
    if (found) {
      const st = await youtubeVideoStatus({ accessToken, videoId: found.videoId });
      return markPublished(found.videoId, `https://www.youtube.com/shorts/${found.videoId}`, youtubeState(st));
    }
    return safeToRetry('Reconciliation: no matching upload exists on the channel.');
  }

  if (post.platform === 'facebook') {
    const fb = await facebookToken({ secrets });
    const version = settings.publishing.facebook.graphVersion;
    if (session.videoId) {
      const st = await facebookReelStatus({ token: fb.page_token, version, videoId: session.videoId });
      if (['published', 'scheduled'].includes(st.publishStatus)) return markPublished(session.videoId, st.permalink ?? `https://www.facebook.com/reel/${session.videoId}/`);
      if (st.error) return safeToRetry(`Reconciliation: Facebook could not take the Reel (${st.error}), so nothing is live.`);
      return resume('The Reel is on Facebook but not published yet — continuing where it stopped.');
    }
    const found = await facebookFindRecentReel({ token: fb.page_token, version, pageId: fb.page_id, description: pkg.platforms.instagram.caption, ...lookup });
    if (found) return markPublished(found.id, found.permalink);
    return safeToRetry('Reconciliation: no matching Reel exists on the Page.');
  }

  // A Reel sent the direct way is asked about there. Without that Page any more (or when Meta refuses its token), only the
  // account itself can be looked at.
  const access = await accessFor({ db, secrets, settings, session });
  const foundReel = async (m, by = access) => markPublished(await idForInstagramLogin({ db, secrets, settings, access: by, media: m, log }), m.permalink);
  const live = access && session.mediaId ? await askDirect(session, instagramMedia({ ...access, mediaId: session.mediaId })) : null;
  if (live) return foundReel({ ...live, id: session.mediaId });
  const st = access && session.containerId && !session.mediaId ? await askDirect(session, instagramContainerStatus({ ...access, containerId: session.containerId })) : null;
  if (st) {
    if (st.code === 'PUBLISHED') {
      // The container reports PUBLISHED — the Reel is on Instagram. A caption search that finds nothing, or fails, is not
      // proof it is missing: clearing the session and re-uploading would create a duplicate public post.
      const hint = `Instagram says this Reel was published, but the app could not find it on your account. ${waysOut('Instagram', 'Reel')}`;
      const found = await instagramFindRecent({ ...access, caption: pkg.platforms.instagram.caption, ...lookup })
        .catch((err) => { waitForOwner(hint); throw err; }); // the job still fails (and retries): a later search can settle it
      if (found) return foundReel(found);
      waitForOwner(hint);
      log('Instagram: container PUBLISHED but Reel not found by caption — needs manual check', null, 'warn');
      return { state: 'needs_reconciliation', needsManualCheck: true };
    }
    if (st.code === 'FINISHED' || (st.code === 'IN_PROGRESS' && session.uploaded)) return resume('Container ready on Instagram — continuing to the publish step.');
    if (st.code === 'IN_PROGRESS' && !session.uploaded) return resume('Container exists but the video was not uploaded — re-sending the video to the same container.');
  }
  const unanswered = isDirect(session) && !st;
  // Its publish request went out: a fresh upload is only his choice, also when Meta calls the container expired or failed.
  const hint = `This Reel was sent to Instagram, but ${unanswered ? 'your Facebook Page, which it went through, cannot be asked about it any more' : 'its upload has ended there without a clear answer'}, and the app could not find it on your account. ${waysOut('Instagram', 'Reel')}`;
  const search = async () => {
    const by = unanswered ? await accessFor({ db, secrets, settings, session: {} }) : access;
    return { by, reel: await instagramFindRecent({ ...by, caption: pkg.platforms.instagram.caption, ...lookup }) };
  };
  const found = await search().catch((err) => { if (mayBeLive(session)) waitForOwner(hint); throw err; });
  if (found.reel) return foundReel(found.reel, found.by);
  if (mayBeLive(session)) {
    waitForOwner(hint);
    return { state: 'needs_reconciliation', needsManualCheck: true };
  }
  return safeToRetry('Reconciliation: no matching Reel exists on the account.');
}

/**
 * The user uploaded by hand (export mode) and reports the post URL so analytics can follow it.
 * With `settings`, the post gets its check-ins (24 h, 72 h, 7 days) like an API post.
 */
export function recordManualPost(db, contentId, { platform, url, expectedApprovalId }, settings = null) {
  if (!publishablePlatforms(getItem(db, contentId)).includes(platform)) throw invalid(`${platform} is not selected for this video`);
  const approval = activeApproval(db, contentId);
  const rows = db.all("SELECT id, platform, state, version_id, approval_id, remote_id, upload_session_json FROM posts WHERE content_id = ? AND platform = ? AND state IN ('published', 'uploaded_private', 'uploaded_unlisted', 'scheduled_remote', 'processing_remote', 'needs_reconciliation', 'uploading') ORDER BY created_at DESC", contentId, platform);
  // The one exception: a post waiting in the manual check (see needsManualCheck). His link settles that same post, also
  // when its approval is gone or another version is recorded since (recording a link sends nothing); the insert below
  // updates it in place.
  const waiting = rows.find(needsManualCheck) ?? null;
  // The page that sent this showed one approval: a link is never recorded against another version than the one he looked at.
  if (expectedApprovalId !== undefined && approval?.id !== expectedApprovalId) throw conflict('The approval changed while this page was open', 'Open the video again, then record the link.');
  const live = waiting ?? rows[0];
  if (!approval && !waiting) throw conflict('Only approved content can be recorded as posted');
  const { remoteId, url: postUrl } = parsePostUrl(platform, url);
  if (live && !waiting) throw conflict(`A ${platform} post is already recorded for this item`);
  const { version_id: versionId, approval_id: approvalId } = waiting ?? { version_id: approval.version_id, approval_id: approval.id };
  const id = newId('post');
  const now = nowIso();
  db.run(
    `INSERT INTO posts (id, content_id, platform, version_id, approval_id, state, mode, remote_id, remote_url, published_at, recovery_hint, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 'published', 'manual', ?, ?, ?, 'Uploaded manually and reported by you; not verified by the app.', ?, ?)
     ON CONFLICT(content_id, platform, version_id) DO UPDATE SET state = 'published', mode = 'manual', remote_id = excluded.remote_id, remote_url = excluded.remote_url, published_at = excluded.published_at, recovery_hint = excluded.recovery_hint, updated_at = excluded.updated_at`,
    id, contentId, platform, versionId, approvalId, remoteId, postUrl, now, now, now
  );
  // An earlier version that went out does not make the current one published.
  if (!waiting || versionId === getItem(db, contentId).current_version_id) moveContent(db, contentId, 'published', `Manual ${platform} post recorded`);
  const post = db.get('SELECT * FROM posts WHERE content_id = ? AND platform = ? AND version_id = ?', contentId, platform, versionId);
  stopChecks(db, post.id);
  if (settings) scheduleSnapshots(db, settings, post.id, post.published_at);
  // A Reel he posted by hand is live too: its Comment → DM rule starts like after an app publish (never fails this).
  if (settings && platform === 'instagram') {
    try { maybeAutoEnableRule(db, settings, contentId); } catch (err) { db.audit('system', 'keyword_dm.auto_on_failed', contentId, { error: String(err?.message ?? err).slice(0, 200) }); }
  }
  return post;
}
