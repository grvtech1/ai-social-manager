// riso.file job: build an import spec from the reel folder and file the finished video.
// Payload: { episodeId, mode: 'dry' | 'save' }
//
// Reads the reel folder:
//   <manifest.importDef>   — import_def.json (Zod-validated)
//   <manifest.clips>       — clips.json
//   stage/timeline.json    — voice stage timeline (convention)
//   app/final.mp4          — the finished video (riso.gate places each passed render here)
//
// Dry run:  validates + runs guards; writes no content rows; records a riso_steps row.
// Save run: same, then files the video (all-or-nothing transaction), updates episode content_id.
// Either mode inserts a riso_steps row (kind='file', input_key=def+clips sha256, status).
//
// Idempotency: a second save with identical inputs returns the same IDs (runImport fingerprint).
//
// Security: all paths are real-path checked to stay strictly inside the reels root.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { convert } from './import-timeline.js';
import { buildImportSpec } from './import-package.js';
import { captureEvidence } from './evidence.js';
import { sendScriptReel, videoOfReel } from './script-reel.js';
import { runImport } from './import-finished.js';
import { getEpisodeById, setEpisodeContentId, insertStep, updateStep } from '../steps-store.js';
import { reelsProjectsRoot } from '../../web/reels-paths.js';
import { safeParseEpisodeManifest } from '../episode/manifest-schema.js';
import { AppError, invalid, notFound } from '../../core/errors.js';
import { filmIsHere } from '../../media/film-gone.js';
import { stripAbsPaths } from '../../core/strip-paths.js';

const TIMELINE_REL = 'stage/timeline.json';
const VIDEO_REL = 'app/final.mp4';
const FILE_SIZE_CAP = 10 * 1024 * 1024; // 10 MB: guard for unusually large def/timeline files

/** Returns true when child is strictly inside parent after lower-casing on Windows. */
function strictlyInside(parent, child) {
  const fold = process.platform === 'win32' ? (s) => s.toLowerCase() : (s) => s;
  const rel = path.relative(fold(parent), fold(child));
  return rel !== '' && rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
}

/** Read and JSON.parse a file; throw with a clear message if missing or too large. */
function readJsonFile(absPath, label) {
  if (!fs.existsSync(absPath)) throw new AppError('riso_file_missing', `${label} not found in the reel folder`);
  const stat = fs.statSync(absPath);
  if (stat.size > FILE_SIZE_CAP) throw new AppError('riso_file_too_large', `${label} is too large (${stat.size} bytes)`);
  return JSON.parse(fs.readFileSync(absPath, 'utf8'));
}

/** Resolve and validate the reel folder path; return { reelDir, realReelDir }. */
function resolveReelDir(reelRel, reelsRoot) {
  let realRoot;
  try { realRoot = fs.realpathSync.native(reelsRoot); }
  catch { throw new AppError('riso_root_missing', 'Reels root not found'); }

  const reelDir = path.join(realRoot, reelRel);
  let realReelDir;
  try { realReelDir = fs.realpathSync.native(reelDir); }
  catch { throw new AppError('riso_reel_missing', `Reel folder not found: ${stripAbsPaths(reelRel)}`); }

  if (!strictlyInside(realRoot, realReelDir)) {
    throw new AppError('riso_path_escape', `Reel folder is not inside the reels root`);
  }
  return { reelDir: realReelDir, realRoot };
}

/** Resolve a path relative to reelDir; require it to stay inside. */
function resolveRelPath(reelDir, relFile, label) {
  const abs = path.join(reelDir, relFile);
  let real;
  try { real = fs.realpathSync.native(abs); }
  catch { throw new AppError('riso_file_missing', `${label} not found: ${stripAbsPaths(relFile)}`); }
  if (!strictlyInside(reelDir, real)) {
    throw new AppError('riso_path_escape', `${label} escapes the reel folder`);
  }
  return real;
}

/** SHA-256 of a string (for the step input_key). */
function sha256Str(s) {
  return createHash('sha256').update(s, 'utf8').digest('hex');
}

/** Inner body: probe + evidence + spec + runImport. Extracted to keep risoFileJob under 50 lines. */
async function runJobBody({ def, clipsRaw, tl, videoSha, realVideo, episodeId, episode, mode, db, paths, appMods, log }) {
  const { probe: probeVideo } = appMods;

  // Probe the video (sha256 was already computed for the baseKey; no need to rehash)
  const probed = await probeVideo(realVideo);
  const durationS = Number(probed.format?.duration ?? 0);

  // Capture evidence ids (save mode only: dry runs skip HTTP calls)
  let evidenceIds = {};
  if (mode === 'save' && appMods.addEvidenceFromUrl) {
    try {
      evidenceIds = await captureEvidence(db, def.SOURCES ?? [], { addEvidenceFromUrl: appMods.addEvidenceFromUrl });
    } catch (err) {
      log(`[warn] evidence capture failed: ${err.message}; continuing without evidence ids`);
    }
  }

  // Build the import spec
  const spec = buildImportSpec({ def, evidenceIds, tl, videoPath: realVideo, videoSha256: videoSha, videoDurationS: durationS });

  // Run the import (dry or save)
  return runImport(spec, { db, paths, appMods, mode, log });
}

/**
 * Run the riso.file job.
 * @param {{ episodeId: string, mode: 'dry'|'save' }} payload
 * @param {{ db, paths, getSettings, appMods, log }} ctx
 * @param {{ _reelsRoot?: string }} opts  — override reels root (tests)
 */
export async function risoFileJob(payload, { db, paths, getSettings, appMods, log = () => {} }, opts = {}) {
  const { episodeId, mode = 'dry' } = payload;

  // 1. Load episode
  const episode = getEpisodeById(db, episodeId);
  if (!episode) throw new AppError('riso_episode_not_found', `Episode not found: ${episodeId}`, { status: 404 });

  // 2. Resolve reel folder
  const reelsRoot = opts._reelsRoot ?? reelsProjectsRoot();
  const { reelDir } = resolveReelDir(episode.reel_rel, reelsRoot);

  // 3. Read and parse episode.json (manifest) — resolved through real-path check
  const episodeJsonPath = resolveRelPath(reelDir, 'episode.json', 'episode.json');
  const rawManifest = readJsonFile(episodeJsonPath, 'episode.json');
  const manifestResult = safeParseEpisodeManifest(rawManifest);
  if (!manifestResult.success) {
    throw new AppError('riso_manifest_invalid', `episode.json is invalid: ${manifestResult.error.issues.map((i) => i.message).join('; ')}`);
  }
  const manifest = manifestResult.data;

  // A reel made from a video's script has no import files: it goes back into that video (script-reel.js).
  const video = videoOfReel(reelDir);
  if (video) {
    const made = resolveRelPath(reelDir, VIDEO_REL, 'the finished video');
    return sendScriptReel({ episode, video, realVideo: made, mode }, { db, paths, appMods, log });
  }

  // 4. Read import_def.json (resolved via manifest path)
  const importDefPath = resolveRelPath(reelDir, manifest.importDef, 'import_def.json');
  const def = readJsonFile(importDefPath, 'import_def.json');

  // 5. Read clips.json
  const clipsPath = resolveRelPath(reelDir, manifest.clips, 'clips.json');
  const clipsRaw = readJsonFile(clipsPath, 'clips.json');

  // 6. Read stage/timeline.json — resolved through real-path check (item 3)
  const tlPath = resolveRelPath(reelDir, TIMELINE_REL, 'stage/timeline.json');
  const stageTimeline = readJsonFile(tlPath, 'stage/timeline.json');

  // 7. Find the final video at app/final.mp4 (convention)
  const videoPath = path.join(reelDir, VIDEO_REL);
  if (!fs.existsSync(videoPath)) {
    throw new AppError('riso_video_missing', `Video not found. Place the finished mp4 at ${VIDEO_REL} inside the reel folder.`);
  }
  // Real-path check: video must stay inside the reels root
  let realVideo;
  try { realVideo = fs.realpathSync.native(videoPath); }
  catch { throw new AppError('riso_video_missing', `Video not accessible: ${videoPath}`); }
  if (!strictlyInside(reelDir, realVideo)) {
    throw new AppError('riso_path_escape', `Video escapes the reel folder`);
  }

  // 8. Compute the video sha256 and input_key from all content inputs.
  //    baseKey covers: import_def, clips, stage/timeline, and the video bytes.
  //    This ensures that any change to video, timeline, or def invalidates a prior dry step.
  //    videoSha is computed here (not inside runJobBody) so the hash is not done twice.
  //    Dry runs include a nonce so each check is recorded independently.
  //    Save runs use the stable baseKey so a done step can be returned as a cache hit.
  const { sha256File, nowIso: nowIsoFn } = appMods;
  const videoSha = await sha256File(realVideo);
  const defStr = JSON.stringify(def);
  const clipsStr = JSON.stringify(clipsRaw);
  const timelineStr = JSON.stringify(stageTimeline);
  const baseKey = sha256Str(defStr + clipsStr + timelineStr + videoSha);
  const inputKey = mode === 'dry' ? sha256Str(baseKey + (nowIsoFn ? nowIsoFn() : new Date().toISOString())) : baseKey;

  // 8a. PAGES path security: validate before any fs call.
  //     Pure-string checks first (absolute / drive / UNC) so no NTLM hash leak on Windows.
  //     Then resolveRelPath confirms the file is inside the reel folder.
  for (const entry of (def.PAGES ?? [])) {
    const filePath = entry[0];
    if (filePath.startsWith('\\\\') || filePath.startsWith('//')) {
      throw invalid(`PAGES file must not be a UNC path: ${filePath}`);
    }
    if (path.isAbsolute(filePath)) {
      throw invalid(`PAGES file must be a relative path, not absolute: ${filePath}`);
    }
    if (/^[a-zA-Z]:/.test(filePath)) {
      throw invalid(`PAGES file must be a relative path, not a drive path: ${filePath}`);
    }
    if (!filePath.endsWith('.png')) {
      throw invalid(`PAGES file must end in .png: ${filePath}`);
    }
    resolveRelPath(reelDir, filePath, 'page screenshot'); // throws if outside reel folder
  }

  // 9. Convert stage timeline + clips → import stage timeline (may throw on bad data)
  const tl = convert(stageTimeline, clipsRaw);

  // 10. For save mode: enforce dry-before-save (a done dry step with the same baseKey must exist).
  //     Also check the step cache (fingerprint idempotency at step level).
  let filedAgain = false;
  if (mode === 'save') {
    const doneDrySteps = db.all(
      "SELECT result_json FROM riso_steps WHERE episode_id = ? AND kind = 'file' AND status = 'done'",
      episodeId,
    );
    const hasPriorDry = doneDrySteps.some((s) => {
      try { return JSON.parse(s.result_json)?.baseKey === baseKey; } catch { return false; }
    });
    if (!hasPriorDry) {
      throw new AppError('riso_dry_required',
        'Run a check first. The video must pass all guards before you can save.', { status: 409 });
    }

    // Step cache: return existing done save step immediately (fingerprint idempotency)
    const cached = db.get(
      "SELECT * FROM riso_steps WHERE episode_id = ? AND kind = 'file' AND input_key = ? AND status = 'done'",
      episodeId, baseKey,
    );
    if (cached?.result_json) {
      const filed = JSON.parse(cached.result_json);
      if (filmIsHere(db.get('SELECT video_path FROM renders WHERE id = ?', filed.renderId ?? null)?.video_path)) {
        log('already filed: returning cached step result');
        return filed;
      }
      // He deleted that film from this computer (src/ops/films.js): the reel is filed again, as a new video.
      updateStep(db, cached.id, { status: 'superseded' });
      filedAgain = true;
    }
  }

  // 11-13. Single try/catch covers step insertion through job body so a UNIQUE constraint
  //        error on insertStep (duplicate live step) is still caught and rethrown cleanly.
  let step;
  let result;
  try {
    // 11. Insert step early so any downstream error still records a failed step
    step = insertStep(db, { episodeId, kind: 'file', status: 'running', inputKey });

    // 12. For save mode: take a DB snapshot before writing any data.
    //     If the snapshot fails refuse the save — don't swallow the error.
    if (mode === 'save') {
      try {
        await appMods.createBackup(db, {});
        log('database backed up before filing');
      } catch (err) {
        throw new AppError('riso_backup_failed',
          `Could not back up the database before filing: ${err.message}`, { status: 500 });
      }
    }

    // 13. Run the job body
    result = await runJobBody({ def, clipsRaw, tl, videoSha, realVideo, episodeId, episode, mode, db, paths, appMods, log });
    // For dry runs, include the baseKey so a later save can verify the same inputs were checked.
    if (mode === 'dry') result = { ...result, baseKey };
    updateStep(db, step.id, { status: 'done', resultJson: result });
  } catch (err) {
    if (step) updateStep(db, step.id, { status: 'failed', error: err.message?.slice(0, 500) });
    throw err;
  }

  // 14. If save mode succeeded and episode has no content_id yet, or its film was gone, update it
  if (mode === 'save' && result.contentId && (!episode.content_id || filedAgain)) {
    setEpisodeContentId(db, episodeId, result.contentId);
  }

  return result;
}
