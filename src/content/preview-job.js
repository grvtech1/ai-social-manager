// Job 'content.preview' (AI Edit plan, stage 6: a fast preview, the final in full quality after): the
// current version made quickly to look at — 540×960, fastest encodes, his own room instead of the
// studio cut-out (src/media/render.js `preview`) — always on this PC. A video keeps only its latest
// preview; a preview is never approved, published, checked by QC, reused as a render, nor does it
// change the video's state.
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../config.js';
import { conflict } from '../core/errors.js';
import { renderContent } from '../media/render.js';
import { insideDir } from '../core/safe-paths.js';
import { parseJson } from '../core/util.js';
import { currentVersion } from './store.js';
import { voiceFor } from '../media/voice-engines.js';

// Voices that cost money per use: a preview would pay for them again.
const PAID_VOICES = new Set(['openai', 'elevenlabs']);

/** A preview's own folder (data/media/<video>/<render id>) — never anything else a stored row may name. */
const ownFolder = (contentId, row) => (row.dir && path.resolve(row.dir) === path.resolve(paths.media, contentId, row.id) ? row.dir : null);

function dropPreviews(db, contentId, rows) {
  for (const o of rows) {
    const dir = ownFolder(contentId, o);
    if (dir && insideDir(paths.media, path.join(dir, 'x'))) fs.rmSync(dir, { recursive: true, force: true });
    db.run('DELETE FROM renders WHERE id = ?', o.id);
  }
}

/** A preview never pays for a voice again, and never sends the sound out for caption timing. */
export function previewAllowed(settings, pkg = null) {
  if (PAID_VOICES.has(voiceFor(settings,pkg).provider)) {
    throw conflict('A preview would pay for the voice again', 'Render the video as usual, or choose a free voice (your own recording, Kokoro, Piper or the Windows voice) in Setup → Production & voice.');
  }
}

/** The settings a preview renders with: caption timing on this PC (never Deepgram). */
const previewTiming = (settings) => (settings.production.timing?.method === 'deepgram' ? { ...settings, production: { ...settings.production, timing: { ...settings.production.timing, method: 'whisper' } } } : settings);

/**
 * Make the preview; the video's earlier previews (and any cut short) are removed once it is made.
 * `render`: for the tests. Returns { renderId, seconds }.
 */
export async function makePreview({ db, secrets, settings, contentId, jobId = null, log = () => {}, render = renderContent }) {
  previewAllowed(settings,currentVersion(db,contentId)?.package);
  // A preview that failed or was cut short goes first; the last good one stays until the new one is made.
  dropPreviews(db, contentId, db.all("SELECT id, dir FROM renders WHERE content_id = ? AND status IN ('previewing', 'preview_failed')", contentId));
  const old = db.all("SELECT id, dir FROM renders WHERE content_id = ? AND status = 'preview'", contentId);
  try {
    const r = await render({ db, secrets, settings: previewTiming(settings), contentId, jobId, log, force: true, preview: true });
    dropPreviews(db, contentId, old);
    return { renderId: r.renderId, seconds: Math.round((r.durationSeconds ?? 0) * 10) / 10 };
  } catch (err) {
    // Its working files go now (the failed row stays, so the reason shows until the next try).
    for (const f of db.all("SELECT id, dir FROM renders WHERE content_id = ? AND status = 'preview_failed'", contentId)) {
      const dir = ownFolder(contentId, f);
      if (dir && insideDir(paths.media, path.join(dir, 'x'))) fs.rmSync(dir, { recursive: true, force: true });
    }
    throw err;
  }
}

/** The video's latest preview: { file, madeAt, seconds, renderSeconds, current } or null. */
export function latestPreview(db, contentId, currentVersionId) {
  const row = db.get("SELECT * FROM renders WHERE content_id = ? AND status = 'preview' ORDER BY created_at DESC LIMIT 1", contentId);
  if (!row?.video_path || !fs.existsSync(row.video_path)) return null;
  return {
    file: row.video_path,
    madeAt: row.finished_at ?? row.created_at,
    seconds: row.duration_s,
    renderSeconds: parseJson(row.timings_json, {}).renderSeconds ?? null,
    current: row.version_id === currentVersionId,
  };
}
