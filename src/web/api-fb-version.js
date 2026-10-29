// POST /api/content/:id/fb-version
// Manually enqueue the Facebook cut (content.fb_version) for an imported video whose render
// arrived before afterRenderFiled ran (e.g. cnt_0mvrx5lnjc2671c9ca4, 143 s PHP2Shell video).
//
// Laptop-only: phone.js PHONE_BLOCKED list blocks POST from phones.
// 409 when the render already fits a Reel (≤ REEL_MAX_SECONDS) or the FB file already exists.
// The job is idempotent: double-pressing does not create a second job (same idempotency key
// as afterRenderFiled uses: `fb:<renderId>`).
import fs from 'node:fs';
import path from 'node:path';
import { enqueue } from '../jobs/queue.js';
import { REEL_MAX_SECONDS } from '../publishing/facebook.js';
import { FB_FILE } from '../media/fb-version.js';
import { AppError, conflict, notFound } from '../core/errors.js';
import { currentVersion, latestRender } from '../content/store.js';
import { parseJson } from '../core/util.js';
import { ok } from './http.js';

/**
 * Enqueue content.fb_version for the latest succeeded render of contentId.
 * Throws conflict (409) when ineligible; notFound (404) when the item or version is missing.
 * Returns { queued: true, renderId, jobId }.
 */
export function enqueueFbVersion(db, contentId) {
  const version = currentVersion(db, contentId);
  if (!version) throw notFound('Content version');

  const render = latestRender(db, version.id);
  if (!render) {
    throw conflict(
      'No succeeded render found — render the video first so a Facebook cut can be made from it.',
      null,
    );
  }

  const durationS = Number(render.duration_s);
  if (durationS <= REEL_MAX_SECONDS) {
    throw conflict(
      `This video is ${Math.round(durationS)} s — it already fits a Facebook Reel (${REEL_MAX_SECONDS} s), no Facebook version is needed.`,
      null,
    );
  }

  const fbVersion = parseJson(render.timings_json, {}).fbVersion ?? null;
  if (fbVersion && render.dir && fs.existsSync(path.join(render.dir, FB_FILE))) {
    throw conflict(
      'Facebook version already exists for this render — check QC for the result.',
      null,
    );
  }

  const job = enqueue(db, {
    type: 'content.fb_version',
    payload: { renderId: render.id },
    idempotencyKey: `fb:${render.id}`,
    maxAttempts: 2,
  });
  return { queued: true, renderId: render.id, jobId: job.id };
}

export function registerFbVersion(router, ctx) {
  const { db } = ctx;

  // Laptop-only write: phone.js PHONE_BLOCKED list keeps phones out via the shared guard.
  // The inline check below is defense-in-depth for callers that bypass the guard (e.g. tests).
  router.post('/api/content/:id/fb-version', (req, res, params) => {
    if (req.viaPhone) throw new AppError('laptop_only', 'Do this on the laptop.', { status: 403 });
    ok(res, enqueueFbVersion(db, params.id), 202);
  });
}
