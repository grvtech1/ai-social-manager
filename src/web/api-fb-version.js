// POST /api/content/:id/fb-version
//   Enqueue content.fb_version (manual=true) for an imported video whose render arrived before
//   afterRenderFiled ran. Works even when the render is approved; the cut is flagged needsReview
//   so the publisher waits for /fb-version/ok before sending to Facebook.
//   Laptop-only: phone.js PHONE_BLOCKED list blocks POST from phones.
//   409 when the render already fits a Reel, the FB file already exists, or no succeeded render.
//   One job at a time: while one is waiting or running, another press returns it; after it finished, a press runs again.
//
// POST /api/content/:id/fb-version/ok
//   Confirm the FB cut looks good. Sets reviewedAt + reviewedBy in timings_json, audits.
//   Laptop-only. 409 when no fb file on disk or already reviewed. Body { renderId, madeAt } = the cut the screen showed: 409 when
//   another one is there now. A request without them (the older screens) confirms the latest cut.
import fs from 'node:fs';
import path from 'node:path';
import { enqueue } from '../jobs/queue.js';
import { REEL_MAX_SECONDS } from '../publishing/facebook.js';
import { FB_FILE, fbParts } from '../media/fb-version.js';
import { AppError, conflict, notFound } from '../core/errors.js';
import { currentVersion, latestRender } from '../content/store.js';
import { nowIso, parseJson } from '../core/util.js';
import { ok, readJson } from './http.js';
import { filmDeletedAt, filmDeletedLine } from '../media/film-gone.js';

const MAX_SCENE_IDS = 40;

/**
 * Pre-validate the raw sceneIds array: must contain only strings, at most MAX_SCENE_IDS items.
 * Returns a de-duplicated copy on success.
 * Throws conflict (409) with a plain English message on failure.
 */
function sanitiseSceneIds(raw) {
  const nonString = raw.find((id) => typeof id !== 'string');
  if (nonString !== undefined) throw conflict(`Scene IDs must be strings; got ${JSON.stringify(nonString)}.`, null);
  if (raw.length > MAX_SCENE_IDS) throw conflict(`Too many scenes: ${raw.length} given, at most ${MAX_SCENE_IDS} allowed.`, null);
  // De-duplicate while preserving order (first occurrence wins)
  const seen = new Set();
  return raw.filter((id) => { if (seen.has(id)) return false; seen.add(id); return true; });
}

/**
 * Sanitise and validate a creator-chosen sceneIds list in one step:
 * - must be strings, at most MAX_SCENE_IDS items (sanitiseSceneIds)
 * - must pass fbParts validation against the version/render (validateSceneIds)
 * Returns the de-duplicated list on success. Throws conflict (409) with a plain English message on failure.
 */
function checkSceneIds(raw, version, render) {
  const clean = sanitiseSceneIds(raw);
  const pkg = version.package;
  const sceneTimings = (parseJson(render.timings_json, {}).scenes ?? []).map((t) => ({ sceneId: t.sceneId, start: t.start, end: t.end }));
  const durationS = Number(render.duration_s);
  if (!sceneTimings.length) {
    throw conflict('Cannot choose scenes: this render has no scene timings yet.', null);
  }
  const plan = fbParts(pkg, sceneTimings, durationS, clean);
  if (plan && plan.rejected) throw conflict(plan.rejected, null);
  return clean;
}

/**
 * Enqueue content.fb_version (manual=true) for the latest succeeded render of contentId.
 * sceneIds: optional creator-chosen list; when given, the existing FB file does not block re-enqueueing.
 * Throws conflict (409) when ineligible; notFound (404) when the item or version is missing.
 * Returns { queued: true, renderId, jobId }.
 */
export function enqueueFbVersion(db, contentId, sceneIds = null) {
  const version = currentVersion(db, contentId);
  if (!version) throw notFound('Content version');

  const render = latestRender(db, version.id);
  if (!render) {
    throw conflict(
      'No succeeded render found — render the video first so a Facebook cut can be made from it.',
      null,
    );
  }

  const gone = filmDeletedAt(render);
  if (gone) throw conflict(filmDeletedLine(gone));
  const durationS = Number(render.duration_s);
  if (durationS <= REEL_MAX_SECONDS) {
    throw conflict(
      `This video is ${Math.round(durationS)} s — it already fits a Facebook Reel (${REEL_MAX_SECONDS} s), no Facebook version is needed.`,
      null,
    );
  }

  // With a custom scene list: sanitise and validate in one step; a re-cut is always allowed.
  // Without: keep the existing refusal when the FB file already exists.
  if (sceneIds != null) {
    sceneIds = checkSceneIds(sceneIds, version, render);
  } else {
    const fbVersion = parseJson(render.timings_json, {}).fbVersion ?? null;
    if (fbVersion && render.dir && fs.existsSync(path.join(render.dir, FB_FILE))) {
      throw conflict(
        'Facebook version already exists for this render — check QC for the result.',
        null,
      );
    }
  }

  // manual: true — bypasses the approval skip in fbVersionJob and marks the cut needsReview.
  // Idempotency key: for a chosen cut, include the sorted sceneIds so each distinct selection can run.
  const sortedIds = sceneIds ? [...sceneIds].sort() : null;
  const idempotencyKey = sortedIds
    ? `fb:${render.id}:choose:${sortedIds.join(',')}`
    : `fb:${render.id}:manual`;
  const job = enqueue(db, {
    type: 'content.fb_version',
    payload: { renderId: render.id, manual: true, ...(sceneIds ? { sceneIds } : {}) },
    idempotencyKey,
    maxAttempts: 2,
    allowRepeat: true, // an explicit press must run again after an earlier job that finished (even as "skipped")
  });
  return { queued: true, renderId: render.id, jobId: job.id };
}

/**
 * Confirm the FB cut: set reviewedAt + reviewedBy on timings_json.fbVersion, audit.
 * Throws conflict (409) when the FB file is missing from disk or already reviewed.
 */
export function markFbVersionOk(db, contentId, seen = {}) {
  const version = currentVersion(db, contentId);
  if (!version) throw notFound('Content version');

  const render = latestRender(db, version.id);
  if (!render) throw conflict('No succeeded render found for this content item.', null);

  const timings = parseJson(render.timings_json, {});
  const fbVersion = timings.fbVersion ?? null;

  if (!fbVersion || !render.dir || !fs.existsSync(path.join(render.dir, FB_FILE))) {
    throw conflict('No Facebook version file exists for this render — make the cut first.', null);
  }

  const otherRender = seen?.renderId !== undefined && seen.renderId !== render.id;
  if (otherRender || (seen?.madeAt !== undefined && seen.madeAt !== (fbVersion.madeAt ?? null))) {
    throw conflict('The Facebook cut was made again after you watched it.', 'Watch the new one, then confirm it.');
  }

  if (fbVersion.reviewedAt) {
    throw conflict('Facebook cut already reviewed — nothing to do.', null);
  }

  const updated = {
    ...fbVersion,
    reviewedAt: nowIso(),
    reviewedBy: 'creator',
  };
  db.run(
    'UPDATE renders SET timings_json = ? WHERE id = ?',
    JSON.stringify({ ...timings, fbVersion: updated }),
    render.id,
  );
  db.audit('owner', 'content.fb_version_ok', contentId, { renderId: render.id });
  // Re-run QC so the stored report flips from warn (needsReview unreviewed) to pass.
  enqueue(db, {
    type: 'content.qc',
    payload: { contentId },
    idempotencyKey: `qc:fb:${render.id}:reviewed`,
    maxAttempts: 2,
  });
  return { ok: true, renderId: render.id, reviewedAt: updated.reviewedAt };
}

export function registerFbVersion(router, ctx) {
  const { db } = ctx;

  // Laptop-only writes: phone.js PHONE_BLOCKED list keeps phones out via the shared guard.
  // The inline viaPhone checks below are defense-in-depth.

  // Enqueue the FB cut for an old/approved render that missed afterRenderFiled.
  // Optional body: { sceneIds: [...] } — creator picks the scenes; a re-cut is then allowed.
  router.post('/api/content/:id/fb-version', async (req, res, params) => {
    if (req.viaPhone) throw new AppError('laptop_only', 'Do this on the laptop.', { status: 403 });
    const body = await readJson(req);
    const sceneIds = Array.isArray(body.sceneIds) && body.sceneIds.length ? body.sceneIds : null;
    ok(res, enqueueFbVersion(db, params.id, sceneIds), 202);
  });

  // Confirm the FB cut looks good; unlocks Facebook publishing.
  router.post('/api/content/:id/fb-version/ok', async (req, res, params) => {
    if (req.viaPhone) throw new AppError('laptop_only', 'Do this on the laptop.', { status: 403 });
    ok(res, markFbVersionOk(db, params.id, await readJson(req)));
  });
}
