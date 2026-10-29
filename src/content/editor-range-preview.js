// M2 Slice 1: render just the selected scene range from the DRAFT package at preview size
// (540×960, ultrafast).  Output is labelled kind:'draft-range-render' and never counts as
// the video's render, never enters approval, and never changes content state.
// Only one range preview is kept per content item; a new one replaces the last.
import fs from 'node:fs';
import path from 'node:path';
import { currentVersion } from './store.js';
import { getEditorDraft } from './edit-drafts.js';
import { invalid, conflict } from '../core/errors.js';
import { paths } from '../config.js';
import { renderContent } from '../media/render.js';
import { mediaUrl } from '../web/http.js';
import { insideDir } from '../core/safe-paths.js';
import { voiceFor } from '../media/voice-engines.js';

const PAID_VOICES = new Set(['openai', 'elevenlabs']);

/** Guard: paid voices would re-charge; free voices and his own recording are fine. */
function rangePreviewAllowed(settings, pkg) {
  if (PAID_VOICES.has(voiceFor(settings, pkg).provider)) {
    throw conflict(
      'A range preview would pay for the voice again',
      'Choose a free voice (your own recording, Kokoro, Piper or the Windows voice) in Setup → Production & voice.',
    );
  }
}

/** Return the render's own folder path when it is ours, else null (guards against crafted DB rows). */
function ownFolder(contentId, row) {
  return row.dir && path.resolve(row.dir) === path.resolve(path.join(paths.media, contentId, row.id))
    ? row.dir
    : null;
}

function removeRow(db, contentId, row) {
  const dir = ownFolder(contentId, row);
  if (dir && insideDir(paths.media, path.join(dir, 'x'))) fs.rmSync(dir, { recursive: true, force: true });
  db.run('DELETE FROM renders WHERE id = ?', row.id);
}

/** Drop all range preview rows for this content (in-progress, failed, succeeded) except `exceptId`. */
function dropRangePreviews(db, contentId, exceptId) {
  for (const status of ['range_previewing', 'range_preview_failed', 'range_preview']) {
    const rows = db.all(
      exceptId
        ? `SELECT id, dir FROM renders WHERE content_id = ? AND status = ? AND id != ?`
        : `SELECT id, dir FROM renders WHERE content_id = ? AND status = ?`,
      ...(exceptId ? [contentId, status, exceptId] : [contentId, status]),
    );
    for (const r of rows) removeRow(db, contentId, r);
  }
}

/**
 * Never speed up or pitch-shift.  Cloud ASR (deepgram) must never run for a range preview —
 * it would charge money for a throwaway render.  If a stored transcript exists on the asset
 * it takes precedence automatically in buildAudio; when it doesn't, use estimated_from_word_count
 * so captions are at least proportional to script length with zero network calls.
 */
export const rangeSettings = (s) =>
  s.production?.timing?.method === 'deepgram'
    ? { ...s, production: { ...s.production, timing: { ...s.production.timing, method: 'estimated_from_word_count' } } }
    : s;

/**
 * Render scenes [sceneFrom, sceneTo] (0-indexed, inclusive) from the current DRAFT package
 * at preview size.  Returns { kind:'draft-range-render', versionId, sceneFrom, sceneTo,
 * durationSeconds, url, renderId }.
 */
export async function renderEditorRangeDraft({ db, contentId, versionId, sceneFrom, sceneTo, secrets, settings, log = () => {} }) {
  const version = currentVersion(db, contentId);
  if (!version || version.id !== versionId) throw conflict('The version changed before the range preview started');

  // Use the draft-applied package so the preview reflects uncommitted edits.
  const draftPackage = getEditorDraft(db, contentId).project.package;
  const sceneCount = draftPackage.scenes.length;
  if (
    !Number.isInteger(sceneFrom) || !Number.isInteger(sceneTo) ||
    sceneFrom < 0 || sceneTo < sceneFrom || sceneTo >= sceneCount
  ) {
    throw invalid(`Choose a scene range within 0–${sceneCount - 1} (${sceneCount} scenes)`);
  }

  rangePreviewAllowed(settings, draftPackage);

  // Drop stale (in-progress, failed) range previews before starting.
  dropRangePreviews(db, contentId, null);
  // Remember the previous good range preview so we can delete it once the new one succeeds.
  const prevGood = db.all(
    "SELECT id, dir FROM renders WHERE content_id = ? AND status = 'range_preview'",
    contentId,
  );

  try {
    const result = await renderContent({
      db,
      secrets,
      settings: rangeSettings(settings),
      contentId,
      log,
      force: true,
      preview: true,
      sceneRange: { from: sceneFrom, to: sceneTo },
      packageHint: draftPackage,
    });

    // Remove stale previews now that the new one is complete.
    dropRangePreviews(db, contentId, result.renderId);
    for (const r of prevGood) removeRow(db, contentId, r);

    const row = db.get('SELECT video_path FROM renders WHERE id = ?', result.renderId);
    return {
      kind: 'draft-range-render',
      versionId,
      sceneFrom,
      sceneTo,
      durationSeconds: result.durationSeconds,
      url: row?.video_path ? mediaUrl(paths.data, row.video_path) : null,
      renderId: result.renderId,
    };
  } catch (err) {
    // Working files for a failed range preview go now; the row (with the error) stays until retried.
    for (const r of db.all(
      "SELECT id, dir FROM renders WHERE content_id = ? AND status = 'range_preview_failed'",
      contentId,
    )) {
      const dir = ownFolder(contentId, r);
      if (dir && insideDir(paths.media, path.join(dir, 'x'))) fs.rmSync(dir, { recursive: true, force: true });
    }
    throw err;
  }
}

/** The latest range preview for `contentId`, or null. */
export function latestRangePreview(db, contentId) {
  const row = db.get(
    "SELECT * FROM renders WHERE content_id = ? AND status = 'range_preview' ORDER BY created_at DESC LIMIT 1",
    contentId,
  );
  if (!row?.video_path || !fs.existsSync(row.video_path)) return null;
  return { renderId: row.id, file: row.video_path, durationSeconds: row.duration_s };
}
