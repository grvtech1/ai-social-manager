// afterRenderFiled: shared post-render hook called after any render row is committed to the DB.
// Enqueues the Facebook version job when the video is longer than a Facebook Reel and Facebook is
// one of the target platforms. Calling it more than once for the same render is safe: the
// idempotency key `fb:<renderId>` prevents duplicate jobs.
import { enqueue } from '../jobs/queue.js';
import { REEL_MAX_SECONDS } from '../publishing/facebook.js';
import { activeApproval } from './store.js';
import { parseJson } from '../core/util.js';

// A job that finishes as "skipped" counts as succeeded and keeps its idempotency key, so on its own it would block
// every later try (4 Nov 2026: an approved 135.7 s render sat with fb:<id> skipped for good). A render with no cut is
// therefore queued again after a skip, but only a few times: a render that keeps skipping for a reason that will not
// change (captions in another language) must not fill the queue each time QC runs.
export const MAX_SKIPPED_FB_RETRIES = 2;

/** How many automatic (not button-press) Facebook-version jobs for this render already finished as "skipped". */
function skippedAutoJobs(db, renderId) {
  return db.get(
    `SELECT COUNT(*) AS n FROM jobs
      WHERE type = 'content.fb_version' AND status = 'succeeded'
        AND json_extract(payload_json, '$.renderId') = ?
        AND json_extract(payload_json, '$.manual') IS NULL
        AND json_extract(result_json, '$.skipped') IS NOT NULL`,
    renderId,
  ).n;
}

/**
 * Post-render steps shared by every filing path (app render, cloud import, external import).
 * One successful job per render: a finished job that made the cut (or a render that carries one) is never queued
 * again; one that only skipped is, up to MAX_SKIPPED_FB_RETRIES times. An approved render is left alone: the job would
 * only skip ("render already approved"); the "Create Facebook version" button is the way for those.
 * @param {object} db
 * @param {string} renderId
 * @param {{ settings: object, log?: function }} opts
 */
export async function afterRenderFiled(db, renderId, { settings, log = () => {} }) {
  const render = db.get('SELECT content_id, duration_s, timings_json FROM renders WHERE id = ?', renderId);
  if (!render) return;
  const durationS = Number(render.duration_s);
  if (!settings.publishing.platforms.includes('facebook') || !(durationS > REEL_MAX_SECONDS)) return;
  if (parseJson(render.timings_json, {}).fbVersion) return;
  const approval = activeApproval(db, render.content_id);
  if (approval && approval.render_id === renderId) return;

  const idempotencyKey = `fb:${renderId}`;
  const existing = db.get('SELECT id, status, result_json FROM jobs WHERE idempotency_key = ?', idempotencyKey);
  const skippedBefore = existing?.status === 'succeeded' && parseJson(existing.result_json, null)?.skipped;
  const retry = Boolean(skippedBefore) && skippedAutoJobs(db, renderId) <= MAX_SKIPPED_FB_RETRIES;
  const job = enqueue(db, {
    type: 'content.fb_version',
    payload: { renderId },
    idempotencyKey,
    maxAttempts: 2,
    allowRepeat: retry,
  });
  if (job.id !== existing?.id) log(`FB version enqueued for render ${renderId} (${durationS.toFixed(1)} s > ${REEL_MAX_SECONDS} s)`);
}

/**
 * Isolated caller: catches any error from afterRenderFiled and logs a warning.
 * Never propagates — a failing enqueue must not delete a committed render's files.
 */
export async function afterRenderFiledSafe(db, renderId, { settings, log = () => {} }) {
  try {
    await afterRenderFiled(db, renderId, { settings, log });
  } catch (err) {
    log(`[warn] afterRenderFiled failed for render ${renderId}: ${err.message}`);
  }
}
