// A YouTube post that is on the platform but not yet known to be public is asked about until it is known. The check
// after the upload gives up after its tries (the laptop offline at that hour): the scheduler then asks again, every
// half hour for a day after the post's time, then once a day. It only reads; nothing is ever sent from here.
import { enqueue, RECONCILE_MAX_ATTEMPTS } from '../jobs/queue.js';

const MIN = 60_000;
const DUE_AFTER_MS = 15 * MIN;
const SOON_MS = 30 * MIN;
const DAY_MS = 24 * 60 * MIN;

/** Queues the checks that are due; returns how many. */
export function askAgainAboutYouTube(db, now = new Date()) {
  const waiting = db.all(`SELECT id, COALESCE(scheduled_at, updated_at) AS time FROM posts
    WHERE platform = 'youtube' AND state IN ('scheduled_remote', 'processing_remote') AND remote_id IS NOT NULL
      AND COALESCE(scheduled_at, updated_at) < ?`, new Date(now.getTime() - DUE_AFTER_MS).toISOString());
  let asked = 0;
  for (const post of waiting) {
    const last = db.get(`SELECT MAX(created_at) AS at, SUM(status IN ('queued', 'running', 'paused')) AS live FROM jobs
      WHERE type = 'publish.verify' AND json_extract(payload_json, '$.postId') = ?`, post.id);
    const every = now.getTime() - new Date(post.time).getTime() < DAY_MS ? SOON_MS : DAY_MS;
    if (last.live || (last.at && now.getTime() - new Date(last.at).getTime() < every)) continue;
    enqueue(db, { type: 'publish.verify', payload: { postId: post.id }, maxAttempts: RECONCILE_MAX_ATTEMPTS, idempotencyKey: `verify:${post.id}:again:${now.toISOString()}` });
    asked += 1;
  }
  return asked;
}
