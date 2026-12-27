// Contract 4 (Wave H2): synthesise narration from a stored voice_narration asset.
// Called by tts.js when voice.provider === 'indicf5'. The Kaggle kernel has already produced
// vo.wav + vo_timeline.json; this module slices the full WAV into per-scene files.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../config.js';
import { ffmpeg } from './ffmpeg.js';
import { speechText } from './tts.js';
import { MissingRequirementError, IntegrationError } from '../core/errors.js';
import {parseJson,sha256File} from '../core/util.js';
import {ownedMediaFile} from '../content/editor-preview.js';
import {isNetworkPath} from '../core/safe-paths.js';

const VOICE_LABELS = Object.freeze({ indicf5: 'IndicF5 (your voice)', voxcpm2: 'VoxCPM2 (your voice)', zonos: 'ZONOS (your voice)' });
// The engine's name and the Studio button that makes its narration, for the error texts below.
const ENGINE_TEXT = Object.freeze({
  indicf5: { name: 'IndicF5', run: 'Poori AI video' },
  voxcpm2: { name: 'VoxCPM2', run: 'AI voice video' },
  zonos: { name: 'ZONOS', run: 'AI voice video' },
});

/**
 * Compute a stable fingerprint for a set of narration scenes.
 * Survives storyboard changes and version bumps as long as the TEXT is the same.
 * Matches the fingerprint stored by voice-runs.js importRun.
 */
export function narrationFingerprint(scenes) {
  return crypto.createHash('sha256')
    .update(scenes.filter((s) => s.narration).map((s) => speechText(s.narration)).join('\n'))
    .digest('hex');
}

/**
 * Look up the voice_narration asset for this content using the narration fingerprint.
 *
 * Returns one of:
 *   { asset: {...meta parsed}, status: 'found' }   — fingerprint match
 *   { asset: {...meta parsed}, status: 'legacy' }  — old asset with no fingerprint (backward compat)
 *   { asset: null,             status: 'changed' } — fingerprinted asset(s) exist but none match
 *   { asset: null,             status: 'missing' } — no voice_narration assets at all
 */
export function findNarrationAsset(db, contentId, fingerprint) {
  // 1. Try fingerprint match (new-style assets from importRun).
  const byFp = db.get(
    `SELECT * FROM assets
     WHERE kind = 'voice_narration'
       AND content_id = ?
       AND json_extract(meta_json, '$.narrationFingerprint') = ?
     ORDER BY created_at DESC LIMIT 1`,
    contentId,
    fingerprint,
  );
  if (byFp) return { asset: { ...byFp, meta: JSON.parse(byFp.meta_json ?? '{}') }, status: 'found' };

  // 2. Are there fingerprinted assets for this content that didn't match?  → script was changed.
  const anyFp = db.get(
    `SELECT id FROM assets
     WHERE kind = 'voice_narration'
       AND content_id = ?
       AND json_extract(meta_json, '$.narrationFingerprint') IS NOT NULL
     LIMIT 1`,
    contentId,
  );
  if (anyFp) return { asset: null, status: 'changed' };

  // 3. Legacy backward-compat: old assets without a fingerprint (pre-Wave H or manual inserts).
  const legacy = db.get(
    `SELECT * FROM assets
     WHERE kind = 'voice_narration'
       AND content_id = ?
     ORDER BY created_at DESC LIMIT 1`,
    contentId,
  );
  if (legacy) return { asset: { ...legacy, meta: JSON.parse(legacy.meta_json ?? '{}') }, status: 'legacy' };

  return { asset: null, status: 'missing' };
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
 * synthesiseIndicF5({ scenes, dir, db, contentId })
 *
 * Slices the stored voice_narration asset into per-scene WAV files.
 * Looks up the asset by narration fingerprint (sha256 of speech text), so the same narration
 * is reused across version bumps (storyboard regen, approval). If the script text changed, it
 * throws a clear Hindi-friendly error prompting the user to re-run IndicF5.
 *
 * The optional `versionId` param is accepted but ignored — kept for call-site backward compat.
 *
 * Returns:
 *   { files: [{ sceneId, file }], provider: 'indicf5', voiceLabel, costUsd: 0, words }
 *
 * Throws:
 *   MissingRequirementError – no narration asset, or the narration text changed.
 *   IntegrationError         – the WAV file is missing from disk, or a scene id is absent.
 */
export async function synthesiseIndicF5({ scenes, dir, db, contentId, versionId: _versionId, narrationAssetId = null, engine = 'indicf5' }) {
  const fp = narrationFingerprint(scenes);
  let found;
  if(narrationAssetId){
    const row=db.get("SELECT * FROM assets WHERE id=? AND content_id=? AND kind='voice_narration'",narrationAssetId,contentId);
    const meta=parseJson(row?.meta_json,null);
    if(!row||!meta||meta.narrationFingerprint!==fp||!ownedMediaFile(row.path)||await sha256File(row.path)!==row.sha256)throw new MissingRequirementError('The selected narration changed or no longer matches this script','Choose a valid voice candidate for this exact version.');
    found={asset:{...row,meta},status:'found'};
  }else found=findNarrationAsset(db,contentId,fp);
  const { asset, status } = found;

  if (status === 'missing') {
    if (engine !== 'indicf5') {
      throw new MissingRequirementError(
        'No AI voice for this version yet',
        'Open this video in Studio and start "AI voice video".',
      );
    }
    throw new MissingRequirementError(
      'No IndicF5 narration for this version yet',
      'Start "Poori AI video" in Studio',
    );
  }
  if (status === 'changed') {
    throw new MissingRequirementError(
      'Script has changed — regenerate voice via Full AI video',
      'Studio → Full AI video',
    );
  }
  // status === 'found' or 'legacy' — asset is non-null

  const metaScenes = asset.meta.scenes ?? [];
  const metaWords = asset.meta.words ?? {};
  const srcWav = asset.path;

  const { name, run } = ENGINE_TEXT[engine] ?? ENGINE_TEXT.indicf5;
  // A narration found by fingerprint is a database path too: a network path is refused before any disk call would open it
  // (6 Dec security review). Any local path stays allowed: a cloud render's narration lives in its job folder.
  if (isNetworkPath(srcWav)) {
    throw new IntegrationError(
      `The ${name} narration file points to another computer (a network path): ${path.basename(String(srcWav))}`,
      { hint: `Start a new "${run}" run to regenerate the narration.`, retryable: false },
    );
  }
  if (!fs.existsSync(srcWav)) {
    throw new IntegrationError(
      `The ${name} narration file is missing from disk: ${path.basename(srcWav)}`,
      { hint: `Start a new "${run}" run to regenerate the narration.`, retryable: false },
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
        `Scene ${scene.id} was not found in the ${name} narration. Re-run "${run}" to regenerate.`,
        { retryable: false },
      );
    }
    const dest = path.join(dir, `indicf5_${i}_${scene.id}.wav`);
    await sliceWav(srcWav, dest, entry.start, entry.end);
    files.push({ sceneId: scene.id, file: dest });
    if (metaWords[scene.id] !== undefined) {
      words[scene.id] = metaWords[scene.id].map((word)=>({...word,start:Math.max(0,word.start-entry.start),end:Math.min(entry.end-entry.start,word.end-entry.start)})).filter((word)=>word.end>word.start);
    }
  }

  return {
    files,
    provider: engine,
    voiceLabel: VOICE_LABELS[engine] ?? 'Cloned voice (your voice)',
    costUsd: 0,
    words,
    continuousFile: srcWav,
    sceneTiming: metaScenes,
    continuousWords: metaWords,
  };
}
