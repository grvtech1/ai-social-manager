// When a published post's numbers are read, and what happens when a reading fails. (19-20 Oct: two videos lost their
// 24-hour numbers because the laptop's internet was down at that minute: the job tried three times in a minute and a
// half and never again, and Home showed "—". Nothing showed before 24 hours either.)
import { enqueue } from '../jobs/queue.js';
import { AppError } from '../core/errors.js';

/** A first reading two hours after posting ("kitne views aaye?"), besides the ages Settings → Analytics lists. */
export const EARLY_HOURS = 2;
/** A reading keeps trying for about three hours (30 s, 1, 2, 4 … then hourly) while the network or secret store is down. */
export const SNAPSHOT_MAX_ATTEMPTS = 10;
/** A missed reading is asked for again at most this often while it can still count. */
export const CATCH_UP_EVERY_HOURS = 6;
const HOUR = 3_600_000;
// Any reading of the post already due (overdue included: it runs next) or due this soon gives, at the post's age now,
// the reading a catch-up would; if the network is still down it fails just as a catch-up would, and is tried again.
const DUE_SOON_MS = 10 * 60_000;

/**
 * The ages a reading counts for at age h, within ±35% of it: one rule for the learning, Compare and the catch-up.
 * 24 × 0.65 is 15.600000000000001, so the edges are rounded to the 2 decimals the Compare page names.
 */
export const windowOf = (h) => [h * 0.65, h * 1.35].map((edge) => Math.round(edge * 100) / 100);

/** Two counts make a rate only when they were read at about the same time: at most a quarter of the target age apart. */
export const readTogether = (ageA, ageB, h) => Math.abs(ageA - ageB) <= h / 4;

const isTyped = (row) => row.source === 'manual_form';

const CORRECTED_WITHIN_HOURS = 1; // typed again this soon corrects the first number, whatever it was typed for
/** Whether typed number b, saved after a, takes its place: it was typed for the same check-in (24h, 72h), or within the hour. */
const corrects = (b, a) => b.id > a.id && ((/^\d+h$/.test(a.snapshot_label ?? '') && b.snapshot_label === a.snapshot_label) || Math.abs(b.post_age_hours - a.post_age_hours) < CORRECTED_WITHIN_HOURS);

/** One post's readings of one metric without the typed ones he corrected. */
export function withoutCorrected(rows) {
  const typed = rows.filter(isTyped);
  return rows.filter((r) => !isTyped(r) || !typed.some((other) => corrects(other, r)));
}

/** The reading nearest to an age. Of two equally near the earlier one; of two at the same moment a typed one, then the one saved last. */
export function nearestTo(rows, age) {
  const order = (a, b) => Math.abs(a.post_age_hours - age) - Math.abs(b.post_age_hours - age) || a.post_age_hours - b.post_age_hours || isTyped(b) - isTyped(a) || b.id - a.id;
  return rows.reduce((best, r) => (best && order(best, r) <= 0 ? best : r), null);
}

/** One post's rows that count at a check-in: inside its window, and a number typed for another check-in stays there. */
export function rowsAt(rows, hours) {
  const [from, to] = windowOf(hours);
  return rows.filter((row) => {
    const age = row.post_age_hours;
    if (!Number.isFinite(age) || age < from || age > to || !Number.isFinite(row.value)) return false;
    // An automatic reading that came late counts for the age it was taken at.
    const asked = /^\d+h$/.test(row.snapshot_label ?? '') ? Number.parseInt(row.snapshot_label, 10) : hours;
    return asked === hours || (!isTyped(row) && age > asked);
  });
}

const savedLater = (a, b) => (b.id ?? 0) - (a.id ?? 0);
const laterCollected = (a, b) => String(b.collected_at ?? '').localeCompare(String(a.collected_at ?? '')) || savedLater(a, b);

/**
 * The one reading of each metric at a check-in, the same on every screen: Map of metric → row. A number he typed comes
 * first (the latest correction); else the one read nearest to that age, then the latest collected, then the one saved
 * last. The order of the rows never matters.
 */
export function readingsAt(rows, hours) {
  const distance = (row) => Math.abs(row.post_age_hours - hours);
  const order = (a, b) => isTyped(b) - isTyped(a) || (isTyped(a) ? savedLater(a, b) : distance(a) - distance(b) || laterCollected(a, b));
  const counted = Map.groupBy(rowsAt(rows, hours), (row) => row.metric);
  return new Map([...counted].map(([metric, list]) => [metric, list.reduce((best, row) => (order(best, row) <= 0 ? best : row))]));
}

/**
 * The bottom number of a rate at check-in h: the one taken for the page (`{ value, ageHours }`), or, when that was read too far
 * from the top number, the reading of `rows` (the same window) nearest to the top number. Null when that is too far as well.
 */
export function bottomOf(topAge, taken, rows, h) {
  if (readTogether(topAge, taken.ageHours, h)) return taken.value;
  const near = nearestTo(withoutCorrected(rows), topAge);
  return near && readTogether(topAge, near.post_age_hours, h) ? near.value : null;
}

/** The ages a published post is read at: the early reading, then Settings → Analytics. */
export const snapshotAges = (settings) => [...new Set([EARLY_HOURS, ...settings.analytics.snapshotAgesHours])].sort((a, b) => a - b);

const collectJob = (postId, h) => ({ type: 'analytics.collect', payload: { postId, label: `${h}h`, ageHours: h }, maxAttempts: SNAPSHOT_MAX_ATTEMPTS });

/** Queue a post's readings from its publish time. */
export function scheduleSnapshots(db, settings, postId, publishedAt) {
  for (const h of snapshotAges(settings)) {
    enqueue(db, { ...collectJob(postId, h), runAfter: new Date(new Date(publishedAt).getTime() + h * HOUR).toISOString(), idempotencyKey: `snap:${postId}:${h}` });
  }
}

/**
 * Readings that never came (failed, or lost) while they can still count: past the reading's age and inside its window,
 * with no reading in the window and no job for it waiting, the reading is asked for again — at most once every
 * CATCH_UP_EVERY_HOURS per post and age. Returns the jobs queued: [{ postId, ageHours }].
 */
export function catchUpSnapshots(db, settings, now = new Date()) {
  const ages = snapshotAges(settings);
  const since = new Date(now.getTime() - windowOf(Math.max(...ages))[1] * HOUR).toISOString();
  const posts = db.all("SELECT id, published_at FROM posts WHERE state = 'published' AND published_at IS NOT NULL AND published_at >= ?", since);
  const soon = new Date(now.getTime() + DUE_SOON_MS).toISOString();
  const slot = Math.floor(now.getTime() / (CATCH_UP_EVERY_HOURS * HOUR));
  const queued = [];
  for (const post of posts) {
    const age = (now.getTime() - Date.parse(post.published_at)) / HOUR;
    for (const h of ages) {
      const [from, to] = windowOf(h);
      if (age < h || age > to) continue;
      if (db.get('SELECT 1 FROM metric_observations WHERE post_id = ? AND post_age_hours BETWEEN ? AND ? LIMIT 1', post.id, from, to)) continue;
      const waiting = db.get(`SELECT 1 FROM jobs WHERE type = 'analytics.collect' AND status IN ('queued', 'running')
        AND json_extract(payload_json, '$.postId') = ? AND (json_extract(payload_json, '$.ageHours') = ? OR run_after <= ?) LIMIT 1`, post.id, h, soon);
      if (waiting) continue;
      const job = enqueue(db, { ...collectJob(post.id, h), idempotencyKey: `snap:${post.id}:${h}:late:${slot}` });
      if (job.status === 'queued' && job.attempts === 0) queued.push({ postId: post.id, ageHours: h });
    }
  }
  return queued;
}

/** A reading is only a read: a secret-store hiccup (DPAPI as the laptop wakes) is tried again, not a dead end. */
export function retryableRead(err) {
  if (err?.code !== 'secret_store_failed' || err.retryable) return err;
  return new AppError(err.code, err.message, { status: err.status, hint: err.hint, details: err.details, retryable: true });
}

/** A post whose numbers should be there by now (past the early reading, with an hour's grace) and are not. */
export function numbersMissing(publishedAt, numbers, now = new Date()) {
  if (!publishedAt || (numbers?.views ?? null) !== null || (numbers?.likes ?? null) !== null) return false;
  return (now.getTime() - Date.parse(publishedAt)) / HOUR > EARLY_HOURS + 1;
}
