// W0.5 Facebook switch: what the owner sees around it. Read-only: nothing here changes the switch, a post or a render.
//  - facebookPreflight: what will not go out once the switch is off (shown before it flips)
//  - skippedWhileOff / listSkipped: Facebook posts whose slot has passed while it was off ("Skipped while Facebook was off")
//  - listWillNotGoOut: Facebook slots still ahead while it is off (they go out only if he turns it back on before then)
//  - facebookEligibility: median views of the last 10 Facebook posts, from the numbers the app already stored
import { publishablePlatforms } from '../content/next-step.js';
import { SKIPPED_LABEL, facebookWasOffAt } from './facebook-switch.js';
export { SKIPPED_LABEL };

const SKIPPABLE_STATES = Object.freeze(['scheduled', 'pending', 'missed']);
export const ELIGIBILITY_POSTS = 10;
export const ELIGIBLE_MEDIAN = 1;
const INDIA_ZONES = /^Asia\/(Kolkata|Calcutta)$/;
const TIME_FORMAT = { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' };

const plural = (n, one, other) => `${n} ${n === 1 ? one : other}`;

/** "3 Dec 2026, 15:30 India time" for an ISO time in his timezone (UTC when none is given or the name is not a zone). */
export function slotText(iso, timezone = 'UTC') {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso ?? '');
  let zone = timezone || 'UTC';
  let text;
  try {
    text = new Intl.DateTimeFormat('en-GB', { ...TIME_FORMAT, timeZone: zone }).format(d);
  } catch {
    zone = 'UTC';
    text = new Intl.DateTimeFormat('en-GB', { ...TIME_FORMAT, timeZone: zone }).format(d);
  }
  if (zone === 'UTC') return `${text} UTC`;
  return `${text}${INDIA_ZONES.test(zone) ? ' India time' : ` (${zone})`}`;
}

const titleOf = (db, contentId) => db.get('SELECT title FROM content_items WHERE id = ?', contentId)?.title ?? '';
const postRow = (db, p, timezone) => ({ id: p.id, contentId: p.content_id, title: titleOf(db, p.content_id), scheduledAt: p.scheduled_at, slotText: slotText(p.scheduled_at, timezone) });

/** Queued Facebook posts, Facebook versions of videos that still stand and are not scheduled yet, and posts being sent right now. */
export function facebookPreflight(db, { timezone } = {}) {
  const queued = db.all("SELECT * FROM posts WHERE platform = 'facebook' AND state IN ('scheduled', 'pending') ORDER BY scheduled_at, id");
  const sending = Number(db.get("SELECT COUNT(*) AS n FROM posts WHERE platform = 'facebook' AND state = 'uploading'").n);
  const versionRows = db.all(`SELECT c.id AS content_id, c.title, c.target_platforms_json, r.id AS render_id
    FROM approvals a JOIN renders r ON r.id = a.render_id JOIN content_items c ON c.id = a.content_id
    WHERE a.decision = 'approved' AND a.revoked_at IS NULL
      AND a.rowid = (SELECT a2.rowid FROM approvals a2 WHERE a2.content_id = a.content_id AND a2.decision = 'approved' AND a2.revoked_at IS NULL ORDER BY a2.created_at DESC, a2.rowid DESC LIMIT 1)
      AND json_extract(r.timings_json, '$.fbVersion') IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM posts p WHERE p.content_id = a.content_id AND p.platform = 'facebook' AND p.state IN ('published', 'scheduled', 'pending', 'uploading'))
    ORDER BY c.title, r.id`).filter((v) => publishablePlatforms({ target_platforms_json: v.target_platforms_json }).includes('facebook'));
  const rows = [
    ...queued.map((p) => ({ kind: 'post', title: titleOf(db, p.content_id), slotText: slotText(p.scheduled_at, timezone) })),
    ...versionRows.map((v) => ({ kind: 'version', title: v.title, slotText: null })),
  ];
  const waiting = queued.length || versionRows.length
    ? `${plural(queued.length, 'approved Facebook post', 'approved Facebook posts')} and ${plural(versionRows.length, 'Facebook version', 'Facebook versions')} will not go out while this is off.`
    : 'No approved Facebook posts or Facebook versions are waiting.';
  const now = sending === 1 ? '1 Facebook post is being sent right now; it will be stopped if it has not reached Facebook yet.'
    : sending > 1 ? `${sending} Facebook posts are being sent right now; they will be stopped if they have not reached Facebook yet.` : '';
  return { posts: queued.length, versions: versionRows.length, sending, rows, message: [waiting, now, 'Nothing is deleted.'].filter(Boolean).join(' ') };
}

/**
 * True for a Facebook post that never went out and whose slot fell while the switch was off. A slot still ahead is not "skipped"
 * (it is skipped only if the switch is still off when its time comes); a post already marked missed stays skipped.
 */
export function skippedWhileOff(db, post, now = Date.now()) {
  if (post?.platform !== 'facebook' || !SKIPPABLE_STATES.includes(post.state) || post.remote_id || !post.scheduled_at) return false;
  if (post.state !== 'missed' && Date.parse(post.scheduled_at) > now) return false;
  return facebookWasOffAt(db, post.scheduled_at);
}

const facebookPosts = (db) => db.all("SELECT * FROM posts WHERE platform = 'facebook' AND state IN ('scheduled', 'pending', 'missed') ORDER BY scheduled_at DESC");
const listOf = (db, rows, limit, timezone) => ({ count: rows.length, posts: rows.slice(0, limit).map((p) => postRow(db, p, timezone)) });

/** Facebook posts that read "Skipped while Facebook was off", newest slot first (at most `limit`), with the full count. */
export const listSkipped = (db, { limit = 20, now = Date.now(), timezone } = {}) => listOf(db, facebookPosts(db).filter((p) => skippedWhileOff(db, p, now)), limit, timezone);

/** Facebook slots still ahead while the switch is off: "Will not go out unless you turn Facebook back on before then" (nearest first). */
export const listWillNotGoOut = (db, { limit = 20, now = Date.now(), timezone } = {}) => listOf(db,
  facebookPosts(db).filter((p) => p.state !== 'missed' && !p.remote_id && Date.parse(p.scheduled_at) > now && facebookWasOffAt(db, p.scheduled_at)).reverse(), limit, timezone);

const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};

/**
 * Median views of the last 10 published Facebook posts, from the numbers already stored (views, else plays). A post with no stored
 * number counts as 0 views and the sentence says how many. Never calls Facebook.
 */
export function facebookEligibility(db) {
  const rows = db.all(`SELECT
      (SELECT value FROM metric_observations o WHERE o.post_id = p.id AND o.metric = 'views' ORDER BY o.collected_at DESC, o.id DESC LIMIT 1) AS views,
      (SELECT value FROM metric_observations o WHERE o.post_id = p.id AND o.metric = 'plays' ORDER BY o.collected_at DESC, o.id DESC LIMIT 1) AS plays
    FROM posts p WHERE p.platform = 'facebook' AND p.state = 'published' ORDER BY COALESCE(p.published_at, p.created_at) DESC, p.id DESC LIMIT ${ELIGIBILITY_POSTS}`);
  if (rows.length < ELIGIBILITY_POSTS) return { enough: false, eligible: null, median: null, zeroCount: 0, message: 'Not enough posts yet' };
  const stored = rows.map((r) => r.views ?? r.plays);
  const zeroCount = stored.filter((v) => v === null || v === undefined).length;
  const mid = median(stored.map((v) => v ?? 0));
  const eligible = mid >= ELIGIBLE_MEDIAN;
  const head = `Median views of the last ${ELIGIBILITY_POSTS} Facebook posts: ${mid}. ${eligible ? 'Eligible.' : `Not eligible yet (needs at least ${ELIGIBLE_MEDIAN}).`}`;
  return { enough: true, eligible, median: mid, zeroCount, message: zeroCount ? `${head} ${zeroCount} of them had no saved number and counted as 0 views.` : head };
}
