// W0.4 F3: catch-up for a missed slot is an OFFER. The app never publishes a stale slot by itself: a missed post is offered
// back to him only while it is still safe, and it goes out only on his click on that slot.
//
// An offer exists while ALL of these hold, as of the `now` that is passed in (never the real clock, so a replay on a copy of
// the database with a faked clock gives the same answer as the day itself):
//   1. the latest attempt of the post (started by `now`) is a "missed" one: no later try, held, failed or published;
//   2. no publish call was sent for it (the deadBeforePublish rule): no publish mark, media id, finish call or video id saved, no remote id;
//   3. its approval is unchanged: not revoked by `now`, and still the video's active approval;
//   4. it is less than 12 hours after the miss was written (CATCH_UP_WINDOW_MS);
//   5. the platform is still switched on in Setup (for Facebook: "Post to Facebook" was on from the slot to now);
//   6. he has not posted it by hand, and no other post of the video is on that platform.
// The key is post id + "@" + the miss time, so the same miss reuses the same key after a restart. A key is used once.
import { activeApproval } from '../content/store.js';
import { conflict, invalid } from '../core/errors.js';
import { parseJson } from '../core/util.js';
import { livePost, mayBeLive, publishJobWaiting, readSession } from './post-check.js';
import { MISS_BECAUSE, missCodeFromText } from './miss-reason.js';
import { retryPost } from './publisher.js';
import { facebookOffBetween } from './facebook-switch.js';

export const CATCH_UP_WINDOW_MS = 12 * 3_600_000;

export const offerKey = (postId, missedAt) => `${postId}@${missedAt}`;

const iso = (ms) => new Date(ms).toISOString();

/**
 * Rule 5: the platform is on in Setup. For Facebook the "Post to Facebook" switch (W0.5) must also have been on for the whole
 * time from the slot to `now`: a slot it held, or one missed while it was off at any moment since, is never offered back.
 */
const platformOn = (db, settings, row, nowIso) => (settings.publishing.platforms ?? []).includes(row.platform)
  && !(row.platform === 'facebook' && facebookOffBetween(db, row.scheduled_at ?? row.missed_at, nowIso));

const hasLedger = (db) => Boolean(db.get("SELECT 1 AS found FROM sqlite_master WHERE type = 'table' AND name = 'catch_up_offers'"));

/** Rule 2. A saved record that cannot be read may name a video that is already there, so it counts as "sent". */
function publishCallSent(post) {
  const session = readSession(post.upload_session_json);
  if (session === null) return true;
  return Boolean(post.remote_id || mayBeLive(session) || session.finishSent || session.finished || session.videoId);
}

// The missed attempts that are the post's latest one at `now` and fall inside the window. Rule 1 and rule 4.
const CANDIDATES = `SELECT a.post_id, a.finished_at AS missed_at, a.error, a.details_json,
    p.content_id, p.platform, p.approval_id, p.scheduled_at, p.published_at, p.state, p.remote_id, p.upload_session_json
  FROM publish_attempts a JOIN posts p ON p.id = a.post_id
  WHERE a.outcome = 'missed' AND a.finished_at IS NOT NULL AND a.finished_at <= ? AND a.finished_at > ?
    AND NOT EXISTS (SELECT 1 FROM publish_attempts b WHERE b.post_id = a.post_id AND b.id > a.id AND b.started_at <= ?)
  ORDER BY a.finished_at`;

/** Rule 3 by the approval's own time stamps. */
function approvalUnchanged(db, row, nowIso) {
  const approval = db.get('SELECT revoked_at FROM approvals WHERE id = ?', row.approval_id);
  return Boolean(approval) && (!approval.revoked_at || approval.revoked_at > nowIso);
}

/** What only the present can answer (the post's saved state today): skipped in a replay of the past. */
function safeToday(db, row) {
  if (row.state !== 'missed' || publishCallSent(row)) return false;
  if (activeApproval(db, row.content_id)?.id !== row.approval_id) return false;
  return !livePost(db, row.content_id, row.platform, row.post_id) && !publishJobWaiting(db, row.post_id);
}

function eligible(db, settings, row, nowIso, replay) {
  if (!platformOn(db, settings, row, nowIso)) return false;
  if (row.published_at && row.published_at <= nowIso) return false; // he posted it by hand
  if (!approvalUnchanged(db, row, nowIso)) return false;
  return replay || safeToday(db, row);
}

function toOffer(row) {
  const reasonCode = parseJson(row.details_json, {}).missReason ?? missCodeFromText(row.error);
  return {
    key: offerKey(row.post_id, row.missed_at), postId: row.post_id, contentId: row.content_id, platform: row.platform,
    slotAt: row.scheduled_at, missedAt: row.missed_at, expiresAt: iso(Date.parse(row.missed_at) + CATCH_UP_WINDOW_MS),
    reasonCode, because: MISS_BECAUSE[reasonCode] ?? MISS_BECAUSE.other,
  };
}

/**
 * The offers open at `now` (ms): [{ key, postId, contentId, platform, slotAt, missedAt, expiresAt, reasonCode, because }].
 * `replay: true` is for a copy of the database with a clock set to the past: what the present alone knows is not asked.
 * Every offer is written once to catch_up_offers (first seen, used). Without that table there are no offers.
 */
export function catchUpOffers(db, settings, now, { replay = false } = {}) {
  if (!hasLedger(db)) return [];
  const nowIso = iso(now);
  const offers = db.all(CANDIDATES, nowIso, iso(now - CATCH_UP_WINDOW_MS), nowIso)
    .filter((row) => eligible(db, settings, row, nowIso, replay)).map(toOffer);
  if (!offers.length) return [];
  return db.tx(() => offers.filter((offer) => {
    db.run(`INSERT OR IGNORE INTO catch_up_offers (offer_key, post_id, platform, slot_at, missed_at, expires_at, reason_code, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, offer.key, offer.postId, offer.platform, offer.slotAt, offer.missedAt, offer.expiresAt, offer.reasonCode, nowIso);
    return !db.get('SELECT used_at FROM catch_up_offers WHERE offer_key = ?', offer.key).used_at;
  }));
}

/**
 * His click on an offer: the offer is checked again as of `now`, its key is marked used, and the post is queued like his
 * Retry (with a job key made from the offer key). One transaction: a refusal anywhere leaves the offer and the post as they were.
 */
export function useCatchUpOffer(db, settings, { key, now = Date.now(), actor = 'owner' }) {
  if (typeof key !== 'string' || !/^.+@.+$/.test(key)) throw invalid('An offer key is needed to post a missed slot');
  return db.tx(() => {
    const offer = catchUpOffers(db, settings, now).find((o) => o.key === key);
    if (!offer) throw conflict('This catch-up offer is no longer available', 'It ended, was already used, or the post changed. Open the video to see what to do.');
    const claimed = db.run('UPDATE catch_up_offers SET used_at = ?, used_by = ? WHERE offer_key = ? AND used_at IS NULL', iso(now), actor, key);
    if (Number(claimed.changes) !== 1) throw conflict('This catch-up offer was already used');
    db.audit(actor, 'post.catch_up', offer.postId, { key, contentId: offer.contentId, platform: offer.platform, missedAt: offer.missedAt });
    return retryPost(db, offer.postId, { settings, actor, idempotencyKey: `publish:${key}` });
  });
}
