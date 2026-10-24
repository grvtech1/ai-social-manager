// Contract 4 (Wave H2): synthesise narration from a stored voice_narration asset.
// Called by tts.js when voice.provider === 'indicf5'. The Kaggle kernel has already produced
// vo.wav + vo_timeline.json; this module slices the full WAV into per-scene files.
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../config.js';
import { ffmpeg } from './ffmpeg.js';
import { MissingRequirementError, IntegrationError } from '../core/errors.js';

const VOICE_LABEL = 'IndicF5 (aapki awaaz)';

/**
 * Look up the most recent voice_narration asset for this content + version.
 * Returns the DB row (with meta_json parsed as a JS object) or null.
 */
function findNarrationAsset(db, contentId, versionId) {
  let row;
  if (versionId) {
    row = db.get(
      `SELECT * FROM assets
       WHERE kind = 'voice_narration'
         AND content_id = ?
         AND json_extract(meta_json, '$.versionId') = ?
       ORDER BY created_at DESC LIMIT 1`,
      contentId,
      versionId,
    );
  } else {
    row = db.get(
      `SELECT * FROM assets
       WHERE kind = 'voice_narration'
         AND content_id = ?
       ORDER BY created_at DESC LIMIT 1`,
      contentId,
    );
  }
  if (!row) return null;
  return { ...row, meta: JSON.parse(row.meta_json ?? '{}') };
}

/**
 * Slice `seconds` of audio from `src` starting at `startSec` (inclusive) to `endSec` (exclusive).
 * Output is 48 kHz mono PCM WAV — the same spec as normaliseWav in tts.js.
 */
async function sliceWav(src, dest, startSec, endSec) {
  const duration = endSec - startSec;
  await ffmpeg([
    '-v', 'error',
    '-ss', String(startSec),
    '-t', String(duration),
    '-i', src,
    '-ac', '1',
    '-ar', '48000',
    '-c:a', 'pcm_s16le',
    dest,
  ], { timeoutMs: 60_000 });
}

/**
 * synthesiseIndicF5({ scenes, dir, db, contentId, versionId })
 *
 * Slices the stored voice_narration asset into per-scene WAV files.
 *
 * Returns:
 *   { files: [{ sceneId, file }], provider: 'indicf5', voiceLabel, costUsd: 0, words }
 *
 * Throws:
 *   MissingRequirementError – when no narration asset exists for this version.
 *   IntegrationError         – when a requested scene is not found in the narration metadata.
 */
export async function synthesiseIndicF5({ scenes, dir, db, contentId, versionId }) {
  const asset = findNarrationAsset(db, contentId, versionId);
  if (!asset) {
    throw new MissingRequirementError(
      'No IndicF5 narration for this version yet',
      'Start "Poori AI video" in Studio',
    );
  }

  const metaScenes = asset.meta.scenes ?? [];
  const metaWords = asset.meta.words ?? {};
  const srcWav = asset.path;

  if (!fs.existsSync(srcWav)) {
    throw new IntegrationError(
      `The IndicF5 narration file is missing from disk: ${path.basename(srcWav)}`,
      { hint: 'Start a new "Poori AI video" run to regenerate the narration.', retryable: false },
    );
  }

  fs.mkdirSync(dir, { recursive: true });

  const files = [];
  const words = {};
  for (let i = 0; i < scenes.length; i += 1) {
    const scene = scenes[i];
    const entry = metaScenes.find((s) => s.id === scene.id);
    if (!entry) {
      throw new IntegrationError(
        `Scene ${scene.id} was not found in the IndicF5 narration. Re-run "Poori AI video" to regenerate.`,
        { retryable: false },
      );
    }
    const dest = path.join(dir, `indicf5_${i}_${scene.id}.wav`);
    await sliceWav(srcWav, dest, entry.start, entry.end);
    files.push({ sceneId: scene.id, file: dest });
    if (metaWords[scene.id] !== undefined) {
      words[scene.id] = metaWords[scene.id];
    }
  }

  return {
    files,
    provider: 'indicf5',
    voiceLabel: VOICE_LABEL,
    costUsd: 0,
    words,
  };
}
