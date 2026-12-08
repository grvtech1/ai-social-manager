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
import { voiceFor, STORED_NARRATION_ENGINES } from '../media/voice-engines.js';

/**
 * Cloud/paid voice providers — a range preview must NEVER call these unless a
 * reusable narration asset already exists.  IndicF5 enqueues Kaggle jobs; ElevenLabs
 * and OpenAI charge money.  Only sapi and other free-local engines are safe with no asset.
 */
export const CLOUD_TTS_ENGINES = Object.freeze(new Set(['elevenlabs', 'openai', 'indicf5', 'voxcpm2', 'zonos']));

/**
 * Throw a Hinglish user-facing error if this content would need to re-synthesise narration
 * via a paid/cloud engine.  If a `audio_narration` or `voice_narration` asset already
 * exists on the item, `renderContent` will reuse it automatically (usesUpload path).
 */
export function assertNarrationReusable(db, contentId, settings, pkg) {
  const provider = voiceFor(settings, pkg).provider;
  if (!CLOUD_TTS_ENGINES.has(provider)) return; // free / local — always safe
  const asset = db.get(
    "SELECT id FROM assets WHERE content_id = ? AND kind IN ('audio_narration','voice_narration') ORDER BY created_at DESC LIMIT 1",
    contentId,
  );
  if (!asset) {
    throw conflict(
      'Run a full render first, then preview a scene range',
      'Run a full AI video or full render in Studio to create the narration asset.',
    );
  }
}

/**
 * Refuse BEFORE entering the render pipeline if:
 *   a) provider is IndicF5 — synthesiseIndicF5 fingerprints ALL scenes; a range subset
 *      always produces a fingerprint mismatch against the full-video voice_narration asset.
 *      There is no safe way to reuse a Kaggle-produced narration for a scene subset.
 *   b) provider is ElevenLabs/OpenAI AND narration text changed in the selected range —
 *      the stored audio_narration no longer matches the draft; showing mismatched audio
 *      would mislead the creator even though usesUpload would silently reuse the old file.
 *
 * Must be called AFTER assertNarrationReusable (asset-existence check) and BEFORE renderContent.
 * versionPkg: the committed version's package (what the narration asset was generated from).
 * draftPkg: the draft-applied package (what the user will see in the preview).
 */
export function assertNarrationTextUnchanged(versionPkg, draftPkg, settings, pkg, sceneFrom, sceneTo) {
  const provider = voiceFor(settings, pkg).provider;
  if (!CLOUD_TTS_ENGINES.has(provider)) return; // free/local — always safe

  // Kaggle-stored narration (indicf5, voxcpm2): the fingerprint is computed over ALL scenes
  // in synthesiseIndicF5. A range-render passes only [sceneFrom..sceneTo] → fingerprint
  // never matches the full-video voice_narration asset → always fails with status='changed'.
  // Refuse early with the same "run a full render first" message. // [slice1-range]
  if (STORED_NARRATION_ENGINES.has(provider)) {
    throw conflict(
      'Run a full render first, then preview a scene range',
      'Kaggle-stored voice fingerprint covers the whole video; a scene-range subset cannot match.',
    ); // [slice1-range]
  }

  // ElevenLabs/OpenAI: if narration text changed in any scene in the range, the stored
  // audio_narration is stale.  Showing mismatched audio is misleading and a future full
  // render would charge money anyway — refuse now with a clear Hinglish message.
  const vScenes = versionPkg?.scenes ?? [];
  const dScenes = draftPkg?.scenes ?? [];
  for (let i = sceneFrom; i <= sceneTo; i++) {
    const vText = (vScenes[i]?.narration ?? '').trim();
    const dText = (dScenes[i]?.narration ?? '').trim();
    if (vText !== dText) {
      throw conflict(
        'Script changed after voice was recorded — a full render is needed to regenerate (paid/Kaggle). Cannot preview against old voice.',
        'Apply the draft first and run a full render to regenerate the narration, then use range preview.',
      );
    }
  }
}

/**
 * When captions timing is set to "deepgram" (cloud ASR) but no stored transcript exists,
 * the range render uses word-count estimation.  Return a Hinglish note so the UI can tell
 * the user that timing will be exact in the full render.
 */
export function computeCaptionTimingNote(settings, narrationAsset) {
  if (settings?.production?.timing?.method !== 'deepgram') return null;
  let meta = null;
  try { meta = narrationAsset?.meta_json ? JSON.parse(narrationAsset.meta_json) : null; } catch {}
  if (meta?.transcript) return null;
  return 'Caption timing is approximate — the full render will have exact timing';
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
 * Drop only the transient (in-progress and failed) range preview rows at the start of a new
 * render attempt.  The last-good `range_preview` row is intentionally preserved so the UI
 * can continue serving it while the new render is in flight.
 * Called at the START of renderEditorRangeDraft, before renderContent.
 */
export function dropInProgressRangePreviews(db, contentId) {
  for (const status of ['range_previewing', 'range_preview_failed']) {
    const rows = db.all(
      'SELECT id, dir FROM renders WHERE content_id = ? AND status = ?',
      contentId, status,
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

  // Guard 1: refuse early if a paid/cloud voice would need to re-synthesise narration.
  // reuse existing narration asset if any, and throw Hinglish refusal if none.
  assertNarrationReusable(db, contentId, settings, draftPackage);
  // Guard 2: refuse if the draft's narration text changed vs the committed version, or if
  // provider is IndicF5 (fingerprint mismatch for range subsets — always refuse). // [slice1-range]
  assertNarrationTextUnchanged(version.package, draftPackage, settings, draftPackage, sceneFrom, sceneTo);

  // Look up narration asset once (before render) so we can compute the caption timing note.
  const narrationAsset = db.get(
    "SELECT * FROM assets WHERE content_id = ? AND kind = 'audio_narration' ORDER BY created_at DESC LIMIT 1",
    contentId,
  );

  // Drop only in-progress and failed range previews before starting.
  // The last-good range_preview row is preserved here so the UI keeps serving it
  // while the new render is in flight.  It is deleted only after renderContent succeeds.
  dropInProgressRangePreviews(db, contentId);
  // Capture the existing good preview now (before renderContent creates the new one)
  // so we can delete it once the new one succeeds.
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
      // Pass original settings (before rangeSettings()) — deepgram was switched to
      // estimated_from_word_count for the render, so captions are approximate.
      captionNote: computeCaptionTimingNote(settings, narrationAsset),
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
