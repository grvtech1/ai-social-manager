// W0.5 Facebook switch: what the owner sees around it. Read-only: nothing here changes the switch, a post or a render.
//  - facebookPreflight: what will not go out once the switch is off (shown before it flips)
//  - skippedWhileOff: did this post's slot fall in a time Facebook was off (shown as "Skipped while Facebook was off")
//  - facebookEligibility: median views of the last 10 Facebook posts, from the numbers the app already stored
import { SKIPPED_LABEL, facebookWasOffAt } from './facebook-switch.js';
export { SKIPPED_LABEL };

const SKIPPABLE_STATES = Object.freeze(['scheduled', 'pending', 'missed']);
export const ELIGIBILITY_POSTS = 10;
export const ELIGIBLE_MEDIAN = 1;

const plural = (n, one, other) => `${n} ${n === 1 ? one : other}`;

/** Queued Facebook posts, and Facebook-version renders of videos whose approval still stands. */
export function facebookPreflight(db) {
  const posts = Number(db.get("SELECT COUNT(*) AS n FROM posts WHERE platform = 'facebook' AND state IN ('scheduled', 'pending')").n);
  const versions = Number(db.get(`SELECT COUNT(DISTINCT r.id) AS n FROM renders r JOIN approvals a ON a.render_id = r.id
    WHERE a.decision = 'approved' AND a.revoked_at IS NULL AND json_extract(r.timings_json, '$.fbVersion') IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM posts p WHERE p.content_id = r.content_id AND p.platform = 'facebook' AND p.state = 'published')`).n);
  const message = posts || versions
    ? `${plural(posts, 'approved Facebook post', 'approved Facebook posts')} and ${plural(versions, 'Facebook version', 'Facebook versions')} will not go out while this is off. Nothing is deleted.`
    : 'No approved Facebook posts or Facebook versions are waiting. Nothing is deleted.';
  return { posts, versions, message };
}

/** True for a Facebook post that never went out and whose slot fell while the switch was off. */
export const skippedWhileOff = (db, post) => post?.platform === 'facebook' && SKIPPABLE_STATES.includes(post.state) && !post.remote_id
  && Boolean(post.scheduled_at) && facebookWasOffAt(db, post.scheduled_at);

const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};

/** Median views of the last 10 published Facebook posts that have a stored number (views, else plays). Never calls Facebook. */
export function facebookEligibility(db) {
  const rows = db.all(`SELECT
      (SELECT value FROM metric_observations o WHERE o.post_id = p.id AND o.metric = 'views' ORDER BY o.collected_at DESC, o.id DESC LIMIT 1) AS views,
      (SELECT value FROM metric_observations o WHERE o.post_id = p.id AND o.metric = 'plays' ORDER BY o.collected_at DESC, o.id DESC LIMIT 1) AS plays
    FROM posts p WHERE p.platform = 'facebook' AND p.state = 'published' ORDER BY COALESCE(p.published_at, p.created_at) DESC, p.id DESC`);
  const counted = rows.map((r) => r.views ?? r.plays).filter((v) => v !== null && v !== undefined).slice(0, ELIGIBILITY_POSTS);
  if (counted.length < ELIGIBILITY_POSTS) return { enough: false, eligible: null, median: null, message: 'Not enough posts yet' };
  const mid = median(counted);
  const eligible = mid >= ELIGIBLE_MEDIAN;
  const head = `Median views of the last ${ELIGIBILITY_POSTS} Facebook posts: ${mid}.`;
  return { enough: true, eligible, median: mid, message: eligible ? `${head} Eligible.` : `${head} Not eligible yet (needs at least ${ELIGIBLE_MEDIAN}).` };
}

/** Facebook posts that read "Skipped while Facebook was off", newest slot first (at most `limit`), with the full count. */
export function listSkipped(db, { limit = 20 } = {}) {
  const rows = db.all("SELECT * FROM posts WHERE platform = 'facebook' AND state IN ('scheduled', 'pending', 'missed') ORDER BY scheduled_at DESC")
    .filter((p) => skippedWhileOff(db, p));
  return { count: rows.length, posts: rows.slice(0, limit).map((p) => ({ id: p.id, contentId: p.content_id, scheduledAt: p.scheduled_at })) };
}
