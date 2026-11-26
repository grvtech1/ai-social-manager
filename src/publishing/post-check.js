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

/** What a page needs to offer the manual check: { needsManualCheck, checking: a job works on that post right now }. */
export function manualCheckState(db, row) {
  const open = needsManualCheck(row);
  return { needsManualCheck: open, checking: open && publishJobRunning(db, row.id) };
}
