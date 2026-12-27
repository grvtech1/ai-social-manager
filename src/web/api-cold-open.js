// Cold-open API: read the current cold-open state and write the owner's choice.
//
// GET  /api/content/:id/cold-open  — { mode, current, suggestion, options }
// PUT  /api/content/:id/cold-open  — { sceneId: string|null } → saves and renders
//   sceneId === 'auto'  → remove the explicit choice (auto mode)
//   sceneId === null    → turn cold open off
//   sceneId = scene id  → choose that scene (must be eligible)
//
// Writing is laptop-only (the next render needs attention there).

import { invalid, notFound } from '../core/errors.js';
import { coldOpenOptions, coldOpenStep, resolveColdOpen, suggestColdOpen } from '../content/cold-open.js';
import { editablePackage, holdIfWaiting } from '../content/presenter-actions.js';
import { addVersion, currentVersion } from '../content/store.js';
import { enqueue } from '../jobs/queue.js';
import { ok, readJson } from './http.js';

// A scene id as the package schema has it (src/content/package-schema.js sceneSchema).
const SCENE_ID = /^[a-z0-9-]{1,12}$/;

/**
 * Save the owner's cold-open choice and queue a render.
 * Returns the new version info, or { unchanged: true } when the choice is already saved (no new version, so an
 * approval stays and nothing renders again).
 */
export function setColdOpen(db, settings, contentId, { sceneId }) {
  const step = coldOpenStep(editablePackage(db, contentId), sceneId);
  if (step.unchanged) return { unchanged: true };
  const v = addVersion(db, contentId, step.pkg, { createdBy: 'owner', note: step.note, actor: 'owner' });
  return { versionNo: v.version_no };
}

export function registerColdOpen(router, ctx) {
  const { db, getSettings, log } = ctx;

  // Current cold-open state: the mode, the raw package setting (for the UI to show the right selection),
  // the resolved choice, the auto-suggestion, and all options.
  router.get('/api/content/:id/cold-open', (req, res, params) => {
    const version = currentVersion(db, params.id);
    if (!version) throw notFound('Content version');
    const settings = getSettings();
    const pkg = version.package;
    const mode = settings.production?.coldOpen ?? 'auto';
    // coValue: what the select shows — 'auto', 'off', or the scene id.
    const coValue = pkg.coldOpen === null ? 'off' : pkg.coldOpen === undefined ? 'auto' : pkg.coldOpen.sceneId;
    ok(res, {
      mode,
      coValue,
      current: resolveColdOpen(pkg, settings),
      suggestion: suggestColdOpen(pkg),
      options: coldOpenOptions(pkg),
    });
  });

  // Save the owner's cold-open choice; queue a render.
  // Laptop-only: phone.js PHONE_BLOCKED list blocks PUT/POST/DELETE.
  router.put('/api/content/:id/cold-open', async (req, res, params) => {
    const body = await readJson(req, 4096);
    const { sceneId } = body ?? {};
    if (sceneId !== null && sceneId !== 'auto' && !(typeof sceneId === 'string' && SCENE_ID.test(sceneId))) {
      throw invalid('sceneId must be a point id, null (off) or "auto"');
    }

    const settings = getSettings();
    const result = setColdOpen(db, settings, params.id, { sceneId });
    if (result.unchanged) {
      ok(res, { version: currentVersion(db, params.id).version_no, unchanged: true, waitingFor: null });
      return;
    }
    // Queue a render unless he is still waiting to record.
    const version = currentVersion(db, params.id);
    const wait = holdIfWaiting(db, settings, params.id);
    if (!wait) enqueue(db, { type: 'content.render', payload: { contentId: params.id, chain: true }, idempotencyKey: `render:${version.id}`, maxAttempts: 2 });

    log?.info?.(`cold-open: ${params.id} cold open set to ${JSON.stringify(sceneId)} (v${result.versionNo})`);
    ok(res, { version: result.versionNo, waitingFor: wait });
  });
}
