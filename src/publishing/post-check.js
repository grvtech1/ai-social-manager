// What a post's saved upload progress says about the owner's manual check. Read by the publisher and by the pages.
import { parseJson } from '../core/util.js';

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

/** What a page needs to offer the manual check: { needsManualCheck, checking: a job works on that post right now }. */
export function manualCheckState(db, row) {
  const open = needsManualCheck(row);
  return { needsManualCheck: open, checking: open && publishJobRunning(db, row.id) };
}
