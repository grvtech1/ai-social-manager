// afterRenderFiled: shared post-render hook called after any render row is committed to the DB.
// Enqueues the Facebook version job when the video is longer than a Facebook Reel and Facebook is
// one of the target platforms. Calling it more than once for the same render is safe: the
// idempotency key `fb:<renderId>` prevents duplicate jobs.
import { enqueue } from '../jobs/queue.js';
import { REEL_MAX_SECONDS } from '../publishing/facebook.js';

/**
 * Post-render steps shared by every filing path (app render, cloud import, external import).
 * @param {object} db
 * @param {string} renderId
 * @param {{ settings: object, log?: function }} opts
 */
export async function afterRenderFiled(db, renderId, { settings, log = () => {} }) {
  const render = db.get('SELECT duration_s FROM renders WHERE id = ?', renderId);
  if (!render) return;
  const durationS = Number(render.duration_s);
  if (settings.publishing.platforms.includes('facebook') && durationS > REEL_MAX_SECONDS) {
    enqueue(db, {
      type: 'content.fb_version',
      payload: { renderId },
      idempotencyKey: `fb:${renderId}`,
      maxAttempts: 2,
    });
    log(`FB version enqueued for render ${renderId} (${durationS.toFixed(1)} s > ${REEL_MAX_SECONDS} s)`);
  }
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
