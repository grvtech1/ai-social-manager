// Screen-recorder API: start and stop a cursor-position sampler on the laptop.
// Both routes are laptop-only (added to PHONE_BLOCKED in phone.js).
//
// POST /api/screen-record/start           → { trackId, startedAt }
// POST /api/screen-record/stop { trackId } → { samples }   (count of raw samples)
import { startCursorTrack, stopCursorTrack } from '../media/cursor-track.js';
import { invalid, notFound } from '../core/errors.js';
import { ok, readJson } from './http.js';

// trackId must match the format produced by startCursorTrack.
const TRACK_ID_RE = /^trk_[0-9a-f]{12}$/;

// ---- Exported handler logic (tested directly without an HTTP server) ----

/** Start a cursor track; returns { trackId, startedAt }. */
export function handleStart() {
  const { id: trackId, startedAt } = startCursorTrack();
  return { trackId, startedAt };
}

/**
 * Stop a cursor track; returns { samples } (count of raw samples collected).
 * Throws validation_failed for a malformed id, not_found for an unknown one.
 */
export function handleStop(trackId) {
  if (!trackId || typeof trackId !== 'string' || !TRACK_ID_RE.test(trackId)) {
    throw invalid('trackId must be a valid track id (trk_<12 hex>)');
  }
  const result = stopCursorTrack(trackId);
  if (!result) throw notFound('Cursor track');
  return { samples: result.samples.length };
}

// ---- Router registration ----

export function registerScreenRecord(router, _ctx) {
  router.post('/api/screen-record/start', async (_req, res) => {
    ok(res, handleStart());
  });

  router.post('/api/screen-record/stop', async (req, res) => {
    const body = await readJson(req, 4096);
    ok(res, handleStop(body?.trackId));
  });
}
