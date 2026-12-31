// What a post's saved upload progress says about the owner's manual check (read by the publisher and by the pages),
// and the jobs that work on a post.
import { nowIso, parseJson } from '../core/util.js';

/**
 * A post's saved upload progress (posts.upload_session_json): {} when nothing is saved, null when something is saved
 * that cannot be read as an object. An unreadable one may name a video that is already on the platform: nothing is
 * sent for it and nothing is written over it, except by his own Retry.
 */
export function readSession(raw) {
  if (raw === null || raw === undefined || raw === '') return {};
  const value = parseJson(raw, null);
  return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
}

// A YouTube video the app has the id of is asked about by that id ("Check platform"), whatever the record says.
export const knownOnYoutube = (post) => post.platform === 'youtube' && Boolean(post.remote_id);

const LIVE_MARKS = Object.freeze(['sendingAt', 'mediaId']);

/** The saved progress says the request that makes an Instagram Reel public went out: it may be live, whatever the post's state. */
export const mayBeLive = (session) => [session, session?.earlier].some((s) => LIVE_MARKS.some((mark) => Boolean(s?.[mark])));

/** The same, asked of a posts row in SQL (a record that cannot be read has no marks). */
const MAY_BE_LIVE = `CASE WHEN json_valid(upload_session_json) THEN COALESCE(${LIVE_MARKS.flatMap((m) => [`json_extract(upload_session_json, '$.${m}')`, `json_extract(upload_session_json, '$.earlier.${m}')`]).join(', ')}) IS NOT NULL ELSE 0 END`;

/** A post reconciliation could not settle on its own (the platform may have the video, the app cannot tell): his call. */
export const needsManualCheck = (post) => {
  if (post?.state !== 'needs_reconciliation') return false;
  const session = readSession(post.upload_session_json);
  return session ? session.needsManualCheck === true : !knownOnYoutube(post);
};

/** Whether the worker is publishing or checking this post right now (a job that only waits for its next try is not). */
export const publishJobRunning = (db, postId) => Boolean(db.get(
  "SELECT 1 AS busy FROM jobs WHERE type IN ('publish.post', 'publish.reconcile') AND status = 'running' AND json_extract(payload_json, '$.postId') = ? LIMIT 1",
  postId,
));

/** Whether a publish job for this post is waiting or running: that job owns what happens to the post next. */
export const publishJobWaiting = (db, postId) => Boolean(db.get(
  "SELECT 1 AS waiting FROM jobs WHERE type = 'publish.post' AND status IN ('queued', 'paused', 'running') AND json_extract(payload_json, '$.postId') = ? LIMIT 1",
  postId,
));

/**
 * His Retry, new time, Cancel or pasted link replaces every platform check of the post, waiting or running. A cancelled
 * job can write and send nothing more (core/job-context.js), so it cannot publish, clear or override what he decided.
 */
export const stopChecks = (db, postId) => db.run(
  "UPDATE jobs SET status = 'cancelled', lease_owner = NULL, lease_expires_at = NULL, finished_at = ?, updated_at = ? WHERE type = 'publish.reconcile' AND status IN ('queued', 'paused', 'running') AND json_extract(payload_json, '$.postId') = ?",
  nowIso(), nowIso(), postId,
);

export const PLATFORM_NAMES = Object.freeze({ youtube: 'YouTube', instagram: 'Instagram', facebook: 'Facebook' });

// A post on its platform, or one that may be (also being sent, or waiting for his check).
const ON_PLATFORM = "'published', 'uploaded_private', 'uploaded_unlisted', 'scheduled_remote', 'processing_remote', 'needs_reconciliation', 'uploading'";

/**
 * A post of this video that is on that platform or may be (`except`: the post that asks). While there is one, nothing
 * else of the video goes there: one rule for Publish, Retry and the publish job. A published one is answered first. One that
 * failed or was missed after its Reel may have gone live counts too, until he cancels it.
 */
export const livePost = (db, contentId, platform, except = '') => db.get(
  `SELECT * FROM posts WHERE content_id = ? AND platform = ? AND id != ? AND (state IN (${ON_PLATFORM}) OR (state != 'cancelled' AND ${MAY_BE_LIVE})) ORDER BY state = 'published' DESC LIMIT 1`,
  contentId, platform, except,
);

/** A post that stopped (failed, missed, held…) after its Reel may have gone live. */
export const isDoubtful = (post) => Boolean(post) && !ON_PLATFORM.includes(`'${post.state}'`) && mayBeLive(readSession(post.upload_session_json));

/**
 * His two ways out once the post's approval was replaced (Retry would be refused), by the buttons' names on the new pages
 * and the old ones.
 */
export const replacedWaysOut = (platform) => `Open ${PLATFORM_NAMES[platform] ?? platform}: if the video is there, press "I posted it myself" (old page: "Record manual post") and paste its link; if it is not there, press "Not on my account" (old page: in Publishing → Posts), then publish the approved video yourself with "Publish or schedule…" or "Publish remaining platforms…" (old page: "Publish…").`;

/**
 * Instead of cancelling them (an edit, a reject, an approval taken back): the posts whose Reel may be live wait for his check,
 * so the next version is not sent beside it. `states`: those the caller would cancel; `postId`: only that post.
 */
export const holdMaybeLive = (db, contentId, states, postId = null) => Number(db.run(
  `UPDATE posts SET state = 'needs_reconciliation', last_error = NULL, recovery_hint = ?, upload_session_json = json_set(upload_session_json, '$.needsManualCheck', json('true')), updated_at = ?
    WHERE content_id = ? AND id = COALESCE(?, id) AND platform = 'instagram' AND state IN (${states.map(() => '?').join(', ')}) AND ${MAY_BE_LIVE}`,
  `This Reel may already be on Instagram: the last try ended before Instagram's answer. ${replacedWaysOut('instagram')}`, nowIso(), contentId, postId, ...states,
).changes ?? 0);

/** What to do about a post that stopped after its Reel may have gone live (see isDoubtful). */
export const maybeLiveHint = (name) => `Open ${name} and look for the video. If it is there, do not send it again. If it is not, press Cancel on the earlier post in Publishing → Posts (new pages: "Open publishing tools"), then send this one again.`;

/** His two answers about a waiting post while another post of the video blocks any new upload. */
const answers = (name) => `Open ${name}: if the video of this post is there, press "I posted it myself" (old page: "Record manual post") and paste its link; if it is not there, press "Not on my account" (old page: in Publishing → Posts).`;

/** Why `post` is not sent while `other` (see livePost) is on the platform or may be: { message, hint: what to do }. */
export function otherPostRefusal(post, other) {
  const name = PLATFORM_NAMES[post.platform] ?? post.platform;
  const waits = needsManualCheck(other);
  const doubtful = isDoubtful(other);
  const unfinished = ['uploading', 'processing_remote', 'needs_reconciliation'].includes(other.state);
  const what = waits ? 'waits for your check' : doubtful ? 'may already be there' : unfinished ? 'is not finished yet' : 'is already there';
  const message = `${name}: another post of this video ${what}, so nothing was sent.`;
  if (needsManualCheck(post)) return { message, hint: answers(name) };
  if (waits) return { message, hint: `Settle that check first: open the video and press "I posted it myself" (old page: "Record manual post") if that upload is on ${name}, or "Not on my account" or "Retry" if it is not (old page: Publishing → Posts). Press Retry on this post only if the video is still not on ${name}.` };
  if (doubtful) return { message, hint: maybeLiveHint(name) };
  if (unfinished) return { message, hint: `Wait for that post to finish, or press "Check platform" on it in Publishing → Posts (new pages: "Open publishing tools"). Press Retry on this post only if the video is then not on ${name}.` };
  return { message, hint: 'A second post is blocked. Press Cancel on this post in Publishing → Posts (new pages: "Open publishing tools"). For a genuinely new video, create a new content item.' };
}

/**
 * What a page needs to offer the manual check: { needsManualCheck, checking: a job works on that post right now,
 * retryBlocked: Retry would be refused, because `approval` (the video's active one) is not the post's, or another post of
 * the video is on that platform or may be }. Then the saved words would name Retry, so the page gets words that name the
 * ways out that work.
 */
export function manualCheckState(db, row, approval) {
  const open = needsManualCheck(row);
  const name = PLATFORM_NAMES[row.platform] ?? row.platform;
  let words = null;
  if (open && livePost(db, row.content_id, row.platform, row.id)) words = `Another post of this video is on ${name} or may be, so this one is not uploaded again. ${answers(name)}`;
  else if (open && approval?.id !== row.approval_id) words = `This post was made with an earlier approval, so it is not uploaded again from here. ${replacedWaysOut(row.platform)}`;
  return { needsManualCheck: open, checking: open && publishJobRunning(db, row.id), retryBlocked: Boolean(words), ...(words ? { recovery_hint: words } : {}) };
}
