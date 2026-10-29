// POST /api/content/:id/animated-render (P5, 29 Oct 2026)
//   Build a HyperFrames animated presenter project for this content item and enqueue
//   a reels.render job. Laptop-only (phone.js PHONE_BLOCKED). Idempotent per content+version.
//   Never publishes; item lands in 'rendered' after the job succeeds.
//
// GET /api/settings → PUT /api/settings: validated rigDir + rhubarbPath fields (validateAnimatedSettings).
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../config.js';
import { AppError, conflict, notFound } from '../core/errors.js';
import { parseJson } from '../core/util.js';
import { getItem, currentVersion } from '../content/store.js';
import { enqueue } from '../jobs/queue.js';
import { getMouthCues } from '../presenter/lipsync.js';
import { buildAnimatedProject } from '../presenter/animated/build.js';
import { validateReelsPaths } from '../web/reels-paths.js';
import { isUncPath, validatePresenterFilePath } from '../presenter/path-validate.js';
import { insideDir } from '../core/safe-paths.js';
import { ok } from './http.js';

// States that cannot receive a new animated render (mid-publish or already approved).
const NOT_RENDERABLE = new Set(['approved', 'scheduled', 'published', 'uploading', 'cancelled']);

// ---------------------------------------------------------------------------
// validateAnimatedSettings — called from PUT /api/settings before saving
// ---------------------------------------------------------------------------

/**
 * Validate the animated presenter path fields before they are stored.
 * Both empty = feature off = valid.
 * Throws AppError (status 412) on any invalid path.
 *
 * @param {{ rigDir: string, rhubarbPath: string }} cfg
 */
export function validateAnimatedSettings({ rigDir, rhubarbPath }) {
  // Both empty → feature off → nothing to check
  if (!rigDir && !rhubarbPath) return;

  if (rigDir) {
    if (isUncPath(rigDir)) {
      throw new AppError(
        'animated_presenter_config',
        'rigDir must not be a UNC path',
        { status: 412 },
      );
    }
    if (!path.isAbsolute(rigDir)) {
      throw new AppError(
        'animated_presenter_config',
        `rigDir must be an absolute path, got: ${rigDir}`,
        { status: 412 },
      );
    }
    if (!fs.existsSync(rigDir)) {
      throw new AppError(
        'animated_presenter_config',
        `rigDir not found: ${rigDir}`,
        { status: 412 },
      );
    }
    if (!fs.statSync(rigDir).isDirectory()) {
      throw new AppError(
        'animated_presenter_config',
        `rigDir is not a directory: ${rigDir}`,
        { status: 412 },
      );
    }
  }

  if (rhubarbPath) {
    // validatePresenterFilePath checks UNC, absolute, exists, isFile — throws AppError on failure
    validatePresenterFilePath(rhubarbPath, 'rhubarbPath');
  }
}

// ---------------------------------------------------------------------------
// pruneAnimatedProjects — keep last N canonical project dirs per content
// ---------------------------------------------------------------------------

/**
 * Remove old animated project directories for contentId (canonical location only).
 * Best-effort: errors are silently swallowed.
 *
 * @param {string} contentId
 * @param {string} currentProjectDir  The directory just built (always kept)
 * @param {number} keep               How many total to keep (default 2)
 */
function pruneAnimatedProjects(contentId, currentProjectDir, keep = 2) {
  const projectsDir = path.join(paths.tmp, 'projects');
  if (!fs.existsSync(projectsDir)) return;
  let entries;
  try {
    entries = fs.readdirSync(projectsDir)
      .map((name) => path.join(projectsDir, name))
      .filter((p) => {
        const base = path.basename(p);
        return (base.startsWith(`${contentId}-animated`) || base.startsWith(`proj-${contentId}`))
          && p !== currentProjectDir
          && fs.existsSync(p);
      })
      .sort((a, b) => {
        try { return fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs; } catch { return 0; }
      });
  } catch { return; }

  // Keep (keep - 1) of the older ones; the current dir is already kept
  entries.slice(keep - 1).forEach((dir) => {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* best-effort */ }
  });
}

// ---------------------------------------------------------------------------
// buildRigConfig — resolve rig config from settings
// ---------------------------------------------------------------------------

/**
 * Build a rigConfig object from stored presenter.animated settings.
 * Returns null when rigDir is not configured.
 */
function buildRigConfig(settings) {
  const anim = settings?.presenter?.animated;
  if (!anim?.rigDir) return null;
  // gsap.min.js lives next to the rig folder (parent of rigDir)
  const gsapPath = path.join(path.dirname(anim.rigDir), 'gsap.min.js');
  return { rigDir: anim.rigDir, gsapPath, rhubarbPath: anim.rhubarbPath ?? '', fps: 30 };
}

// ---------------------------------------------------------------------------
// enqueueAnimatedRender — main action
// ---------------------------------------------------------------------------

/**
 * Build the HyperFrames animated presenter project for `contentId` and
 * enqueue a `reels.render` job.
 *
 * Injectable options (for tests):
 *   _rigConfig  — override rig config (skips buildRigConfig from settings)
 *   _outDir     — parent directory for the project (default: paths.tmp)
 *   _getMouthCues — replace the lipsync call
 *
 * Returns { queued: true, jobId, projectDir }.
 * Throws conflict (409) for bad states, idempotency, or missing voice.
 * Throws AppError (412) when the rig is not configured.
 */
export async function enqueueAnimatedRender(db, settings, contentId, {
  _rigConfig = null,
  _outDir = null,
  _getMouthCues: getMouthCuesFn = getMouthCues,
} = {}) {
  // 1. Load content item and guard its state
  const item = getItem(db, contentId);
  if (NOT_RENDERABLE.has(item.state)) {
    throw conflict(
      `Cannot build animated render: content is '${item.state}'. Only scripted or review content can be rendered.`,
      'Change the content state before requesting a render.',
    );
  }

  // 2. Current version must exist
  const version = currentVersion(db, contentId);
  if (!version) throw notFound('Content version');

  // 3. Idempotency: one running/queued job per content+version
  const idemKey = `animated:render:${contentId}:${version.id}`;
  const existingJob = db.get(
    "SELECT id, status FROM jobs WHERE idempotency_key = ? AND status IN ('queued', 'running', 'paused')",
    idemKey,
  );
  if (existingJob) {
    throw conflict(
      'A render is already queued or running for this content — wait for it to finish.',
      'Check the Jobs page to see its progress or cancel it first.',
    );
  }

  // 4. Resolve rig config (injectable or from settings)
  const rigConfig = _rigConfig ?? buildRigConfig(settings);
  if (!rigConfig || !rigConfig.rigDir) {
    throw new AppError(
      'animated_presenter_config',
      'Animated presenter rig is not configured. Set presenter.animated.rigDir in Settings.',
      { status: 412 },
    );
  }

  // 5. Find the latest voice narration asset for this content
  const voiceAsset = db.get(
    `SELECT * FROM assets
     WHERE content_id = ?
       AND kind IN ('voice_narration', 'audio_narration')
     ORDER BY CASE kind WHEN 'voice_narration' THEN 0 ELSE 1 END, created_at DESC
     LIMIT 1`,
    contentId,
  );
  if (!voiceAsset) {
    throw conflict(
      'No voice narration found for this content — generate voice first.',
      'Use the Voice step in Studio to create a narration, then try again.',
    );
  }

  // Validate that the voice file is inside an app-owned folder before copying
  const voicePath = voiceAsset.path;
  if (!insideDir(paths.uploads, voicePath) && !insideDir(paths.media, voicePath)) {
    throw new AppError(
      'animated_presenter_config',
      'Voice file is outside the app-owned folders and cannot be used.',
      { status: 422 },
    );
  }

  // 6. Extract word times and scene timings from asset meta_json
  const meta = parseJson(voiceAsset.meta_json, {});
  // Priority: transcriptAligned (Hindi CTC aligner output) → meta.words (per-scene)
  const rawWords = meta.transcriptAligned?.words ?? meta.words ?? {};
  const wordTimes = Object.entries(rawWords).map(([sceneId, words]) => ({ sceneId, words }));

  // 7. Get scenes from version package; apply scene timings stored in asset meta
  const scenes = version.package?.scenes ?? [];
  const sceneTimingsRaw = Array.isArray(meta.scenes) ? meta.scenes : [];
  const scenesWithTiming = scenes.map((sc) => {
    const timing = sceneTimingsRaw.find((t) => t.sceneId === sc.id);
    return timing ? { ...sc, start: timing.start, end: timing.end } : sc;
  });

  // 8. Compute total duration from last scene end (fallback: 30 s)
  const duration = scenesWithTiming.reduce((max, sc) => Math.max(max, sc.end ?? 0), 0) || 30;

  // 9. Generate mouth cues (neutral when rhubarbPath is empty)
  const fps = rigConfig.fps ?? 30;
  const nFrames = Math.ceil(duration * fps);
  const { shapes: mouthCues } = await getMouthCuesFn({
    voiceFile: voicePath,
    rhubarbPath: rigConfig.rhubarbPath ?? '',
    align: { units: [] },
    levels: [],
    fps,
    nFrames,
  });

  // 10. Build the HyperFrames project
  const outDir = _outDir ?? null;
  const buildResult = await buildAnimatedProject({
    db,
    contentId,
    scenes: scenesWithTiming,
    voiceFile: voicePath,
    mouthCues,
    rigConfig,
    duration,
    blinks: null,
    outDir,
    wordTimes: wordTimes.length ? wordTimes : null,
    poseTriggers: null,  // reserved for M2 scene cards
  });

  // 11. Determine the voice file inside the project (what reels.render will use)
  const projectVoiceFile = buildResult.voiceFile
    ?? path.join(buildResult.projectDir, 'assets', 'vo.wav');

  // 12. Validate all three paths are inside paths.tmp (the allowed root for animated projects)
  validateReelsPaths(buildResult.projectDir, projectVoiceFile, buildResult.specFile, paths.tmp);

  // 13. Enqueue reels.render job
  const job = enqueue(db, {
    type: 'reels.render',
    payload: {
      contentId,
      versionId: version.id,
      projectDir: buildResult.projectDir,
      voiceFile: projectVoiceFile,
      specFile: buildResult.specFile,
    },
    idempotencyKey: idemKey,
    maxAttempts: 2,
  });

  // 14. Prune old project dirs (keep last 2 per content in canonical location)
  pruneAnimatedProjects(contentId, buildResult.projectDir, 2);

  return { queued: true, jobId: job.id, projectDir: buildResult.projectDir };
}

// ---------------------------------------------------------------------------
// registerAnimatedRender — attach route to the Express-compatible router
// ---------------------------------------------------------------------------

export function registerAnimatedRender(router, ctx) {
  const { db, settings } = ctx;

  // Laptop-only: phone.js PHONE_BLOCKED keeps phones out; inline check is defence-in-depth.
  router.post('/api/content/:id/animated-render', async (req, res, params) => {
    if (req.viaPhone) throw new AppError('laptop_only', 'Do this on the laptop.', { status: 403 });
    ok(res, await enqueueAnimatedRender(db, settings(), params.id), 202);
  });
}
