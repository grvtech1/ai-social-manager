// POST /api/content/:id/animated-render (P5, 29 Oct 2026)
//   Build a HyperFrames animated presenter project for this content item and enqueue
//   a reels.render job. Laptop-only (phone.js PHONE_BLOCKED). Idempotent per content.
//   Never publishes; item lands in 'rendered' after the job succeeds.
//
// rigDir and rhubarbPath are LOCAL_ONLY_SETTINGS (src/core/local-tools.js):
//   set them in data/local-tools.json (animatedRigDir, animatedRhubarbPath), never over HTTP.
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../config.js';
import { AppError, conflict, notFound, invalid } from '../core/errors.js';
import { parseJson, nowIso } from '../core/util.js';
import { getItem, currentVersion } from '../content/store.js';
import { assertNotFinished } from '../content/finished-reel.js';
import { isWorking, WORKING_NOW } from '../content/working.js';
import { enqueue } from '../jobs/queue.js';
import { getMouthCues } from '../presenter/lipsync.js';
import { buildAnimatedProject } from '../presenter/animated/build.js';
import { validateReelsPaths } from '../web/reels-paths.js';
import { isUncPath, validatePresenterFilePath } from '../presenter/path-validate.js';
import { insideDir } from '../core/safe-paths.js';
import { localTools } from '../core/local-tools.js';
import { ok } from './http.js';

// States that CAN receive a new animated render.
// Only scripted and review_required content — mid-publish or published states are blocked.
const RENDERABLE_STATES = new Set(['scripted', 'review_required']);

/**
 * The animated projects root — a sub-folder of paths.tmp dedicated to animated presenter
 * projects. Both validateReelsPaths and the enqueue function use this exact path so there
 * is only one root, eliminating the H2 root mismatch.
 */
export function animatedProjectsRoot() {
  return path.join(paths.tmp, 'animated-projects');
}

// ---------------------------------------------------------------------------
// validateAnimatedSettings — called from PUT /api/settings before saving
// ---------------------------------------------------------------------------

/**
 * Validate the animated presenter path fields read from data/local-tools.json.
 * Called at spawn time (not over HTTP — rigDir/rhubarbPath are LOCAL_ONLY_SETTINGS).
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
        `rigDir must be an absolute path, got: ${path.basename(rigDir)} — set it in data\\local-tools.json`,
        { status: 412 },
      );
    }
    if (!fs.existsSync(rigDir)) {
      throw new AppError(
        'animated_presenter_config',
        `rigDir not found: ${path.basename(rigDir)}`,
        { status: 412 },
      );
    }
    if (!fs.statSync(rigDir).isDirectory()) {
      throw new AppError(
        'animated_presenter_config',
        `rigDir is not a directory: ${path.basename(rigDir)}`,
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
 * Remove old animated project directories for contentId under the animated-projects root.
 * Uses an exact prefix match `${contentId}-` (with trailing separator) to avoid matching
 * other content IDs that share a prefix. Best-effort: errors are silently swallowed.
 *
 * @param {string} contentId
 * @param {string} currentProjectDir  The directory just built (always kept)
 * @param {number} keep               How many total to keep (default 2)
 */
function pruneAnimatedProjects(contentId, currentProjectDir, keep = 2) {
  const projectsDir = animatedProjectsRoot();
  if (!fs.existsSync(projectsDir)) return;
  // Exact prefix: contentId + hyphen separator (prevents cnt_abc matching cnt_abcde).
  const prefix = `${contentId}-`;
  let entries;
  try {
    entries = fs.readdirSync(projectsDir)
      .map((name) => path.join(projectsDir, name))
      .filter((p) => {
        const base = path.basename(p);
        return base.startsWith(prefix)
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
 * Build a rigConfig object from data/local-tools.json (H1: not from HTTP-settable settings).
 * Validates the paths at spawn time before returning.
 * Returns null when animatedRigDir is not configured in local-tools.json.
 */
function buildRigConfig(_settings) {
  const { animatedRigDir: rigDir, animatedRhubarbPath: rhubarbPath, animatedGsapPath } = localTools();
  if (!rigDir) return null;
  // Validate at spawn time (re-validate even if settings exist from an earlier session)
  validateAnimatedSettings({ rigDir, rhubarbPath: rhubarbPath || '' });
  // gsap.min.js: use the explicitly configured path when set (it may live in a separate vendor
  // directory such as spikes/hyperframes-c0/proj/assets/vendor).  Fall back to the sibling-of-rig
  // convention only when animatedGsapPath is not set in data/local-tools.json.
  const gsapPath = animatedGsapPath || path.join(path.dirname(rigDir), 'gsap.min.js');
  return { rigDir, gsapPath, rhubarbPath: rhubarbPath || '', fps: 30 };
}

// ---------------------------------------------------------------------------
// enqueueAnimatedRender — main action
// ---------------------------------------------------------------------------

/** The version an animated render may be made of now; throws when the video's state (L4), a missing version or a finished reel forbids it. */
function renderableVersion(db, contentId) {
  const item = getItem(db, contentId);
  if (!RENDERABLE_STATES.has(item.state)) {
    throw conflict(
      `Cannot build animated render: content is '${item.state}'. Only scripted and review_required content can be rendered.`,
      'Change the content state before requesting a render.',
    );
  }
  const version = currentVersion(db, contentId);
  if (!version) throw notFound('Content version');
  assertNotFinished(db, contentId); // a finished reel is never replaced by a new render
  return version;
}

/**
 * Build the HyperFrames animated presenter project for `contentId` and
 * enqueue a `reels.render` job.
 *
 * Injectable options (for tests):
 *   _rigConfig    — override rig config (skips buildRigConfig from local-tools.json)
 *   _outDir       — parent directory for the project (default: animatedProjectsRoot())
 *   _getMouthCues — replace the lipsync call
 *
 * Returns { queued: true, jobId, projectDir, specFile }.
 * Throws conflict (409) for bad states, idempotency, or missing voice.
 * Throws AppError (412) when the rig is not configured.
 * Throws AppError (400) when word times contain non-numeric values (L5).
 */
export async function enqueueAnimatedRender(db, settings, contentId, {
  _rigConfig = null,
  _outDir = null,
  _getMouthCues: getMouthCuesFn = getMouthCues,
} = {}) {
  // 1-2. The item's state, its current version, and no finished reel
  const version = renderableVersion(db, contentId);

  // 3. Idempotency: one running/queued job per content (M2: not per version)
  const idemKey = `animated:render:${contentId}`;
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
  if (isWorking(db, contentId)) throw conflict(WORKING_NOW);

  // 4. Resolve rig config (injectable or from local-tools.json via H1 pattern)
  const rigConfig = _rigConfig ?? buildRigConfig(settings);
  if (!rigConfig || !rigConfig.rigDir) {
    throw new AppError(
      'animated_presenter_config',
      'Animated presenter rig is not configured. Set animatedRigDir in data\\local-tools.json.',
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

  // M2: fail fast if the voice file doesn't exist on disk (never fall back to an old vo.wav)
  const voicePath = voiceAsset.path;
  if (!fs.existsSync(voicePath)) {
    throw conflict(
      'Voice narration file not found on disk — regenerate the voice and try again.',
      'The voice asset exists in the database but its file is missing from disk.',
    );
  }

  // L2: Validate that the voice file is inside an app-owned folder (lstat before copying)
  if (!insideDir(paths.uploads, voicePath) && !insideDir(paths.media, voicePath)) {
    throw new AppError(
      'animated_presenter_config',
      'Voice file is outside the app-owned folders and cannot be used.',
      { status: 422 },
    );
  }

  // 6. Extract word times and scene timings from asset meta_json
  const meta = parseJson(voiceAsset.meta_json, {});

  // M3: Handle multiple word-time formats in priority order (transcriptAligned > meta.words > transcript):
  //   (a) meta.transcriptAligned.words — dict { sceneId: [{text,start,end}] } (takes priority over meta.words)
  //   (b) meta.transcriptAligned — flat array parallel to transcript.words (real aligner flat format)
  //   (c) meta.words — dict { sceneId: [{text,start,end}] } from voice_narration pipeline
  //   (d) meta.transcript.words — Whisper flat array (uploaded real voice)
  let wordTimes = null;

  if (meta.transcriptAligned) {
    if (Array.isArray(meta.transcriptAligned) && Array.isArray(meta.transcript?.words)) {
      // Format (b): flat aligned array parallel to transcript.words — group by scene timing
      const sceneTimingsAligned = Array.isArray(meta.scenes) ? meta.scenes : [];
      wordTimes = groupWordsByScene(
        meta.transcript.words.map((w, i) => {
          const al = meta.transcriptAligned[i];
          return {
            text: w.text,
            start: (al?.s != null && isFinite(al.s)) ? al.s : w.start,
            end: (al?.e != null && isFinite(al.e)) ? al.e : w.end,
          };
        }),
        sceneTimingsAligned,
      );
    } else if (
      meta.transcriptAligned.words
      && typeof meta.transcriptAligned.words === 'object'
      && !Array.isArray(meta.transcriptAligned.words)
    ) {
      // Format (a): transcriptAligned.words is a per-scene dict (same format as meta.words)
      const alignedEntries = Object.entries(meta.transcriptAligned.words);
      for (const [sceneId, words] of alignedEntries) {
        if (!Array.isArray(words)) continue;
        for (const w of words) {
          if (typeof w.start !== 'number' || !isFinite(w.start)
            || typeof w.end !== 'number' || !isFinite(w.end)) {
            throw invalid(
              `Word time for scene '${sceneId}' has non-numeric start/end — check the voice asset`,
            );
          }
        }
      }
      wordTimes = alignedEntries.map(([sceneId, words]) => ({ sceneId, words }));
    }
    // If transcriptAligned is present but in an unrecognised format, fall through to meta.words.
  }

  if (!wordTimes && meta.words && typeof meta.words === 'object' && !Array.isArray(meta.words)) {
    // Format (c): per-scene dict from meta.words — validate numerics before using (L5)
    const entries = Object.entries(meta.words);
    for (const [sceneId, words] of entries) {
      if (!Array.isArray(words)) continue;
      for (const w of words) {
        if (typeof w.start !== 'number' || !isFinite(w.start)
          || typeof w.end !== 'number' || !isFinite(w.end)) {
          throw invalid(
            `Word time for scene '${sceneId}' has non-numeric start/end — check the voice asset`,
          );
        }
      }
    }
    wordTimes = entries.map(([sceneId, words]) => ({ sceneId, words }));
  } else if (!wordTimes && Array.isArray(meta.transcript?.words)) {
    // Format (d): Whisper flat array — group by scene timing
    const sceneTimingsRaw3 = Array.isArray(meta.scenes) ? meta.scenes : [];
    for (const w of meta.transcript.words) {
      if (typeof w.start !== 'number' || !isFinite(w.start)
        || typeof w.end !== 'number' || !isFinite(w.end)) {
        throw invalid('Transcript word time is non-numeric — check the voice asset');
      }
    }
    wordTimes = groupWordsByScene(meta.transcript.words, sceneTimingsRaw3);
  }

  // 7. Get scenes from version package; apply scene timings stored in asset meta
  const scenes = version.package?.scenes ?? [];
  const sceneTimingsRaw = Array.isArray(meta.scenes) ? meta.scenes : [];
  const scenesWithTiming = scenes.map((sc) => {
    const timing = sceneTimingsRaw.find((t) => t.sceneId === sc.id);
    return timing ? { ...sc, start: timing.start, end: timing.end } : sc;
  });

  // 8. M3: Compute total duration — probe the voice file when ffprobe is available, else from scenes
  let duration = scenesWithTiming.reduce((max, sc) => Math.max(max, sc.end ?? 0), 0);
  if (!duration) {
    try {
      const { durationOf } = await import('../media/ffmpeg.js');
      const probed = await durationOf(voicePath);
      if (probed > 0) duration = probed;
    } catch {
      // ffprobe not available: fall back to scene-based duration
    }
    if (!duration) duration = 30; // last-resort fallback
  }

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

  // 10. M4: Determine disclosure profile based on voice kind
  // voice_narration = TTS/generated (syntheticVoice: true)
  // audio_narration = real uploaded voice (syntheticVoice: false)
  const syntheticVoice = voiceAsset.kind === 'voice_narration';
  const disclosureProfile = {
    syntheticPresenter: true,  // Muse rig is an animated avatar — always true
    aiTwin: false,             // Muse is NOT "my real face" — never true for Muse rig
    syntheticVoice,
  };

  // 11. M2: Fresh project folder per build — <contentId>-<versionId>-<ts>
  const ts = Date.now();
  const projectsRoot = _outDir ?? animatedProjectsRoot();
  fs.mkdirSync(projectsRoot, { recursive: true });

  const buildResult = await buildAnimatedProject({
    db,
    contentId,
    versionId: version.id,
    ts,
    scenes: scenesWithTiming,
    voiceFile: voicePath,
    mouthCues,
    rigConfig,
    duration,
    blinks: null,
    outDir: projectsRoot,
    wordTimes: wordTimes?.length ? wordTimes : null,
    poseTriggers: null,
    package: version.package ?? null,
    disclosureProfile,
  });

  // 12. Determine the voice file inside the project (what reels.render will use)
  const projectVoiceFile = buildResult.voiceFile
    ?? path.join(buildResult.projectDir, 'assets', 'vo.wav');

  // 13. Validate all three paths are inside animatedProjectsRoot (the canonical root for both
  //     validateReelsPaths at enqueue time and the job re-validation at run time — H2 fix).
  validateReelsPaths(buildResult.projectDir, projectVoiceFile, buildResult.specFile, projectsRoot);

  // The project took seconds to make: what was true at the press is asked again, with nothing between this and the enqueue
  try {
    renderableVersion(db, contentId);
    if (isWorking(db, contentId)) throw conflict(WORKING_NOW);
  } catch (err) {
    fs.rmSync(buildResult.projectDir, { recursive: true, force: true }); // this call's own fresh folder
    throw err;
  }

  // 14. Enqueue reels.render job (idempotency key is per-content, not per-version — M2)
  const job = enqueue(db, {
    type: 'reels.render',
    payload: {
      contentId,
      versionId: version.id,
      projectDir: buildResult.projectDir,
      voiceFile: projectVoiceFile,
      specFile: buildResult.specFile,
      // H2: signal to handlers.js to validate paths against animatedProjectsRoot() not reelsProjectsRoot()
      root: 'animated',
      // M3 security: disclosureProfile in the payload is the trusted source; reels-render.js ignores
      // any disclosureProfile written to spec.json (untrusted artifact on disk).
      disclosureProfile,
    },
    idempotencyKey: idemKey,
    maxAttempts: 2,
  });

  // 15. Prune old project dirs (keep last 2 per content in animatedProjectsRoot)
  pruneAnimatedProjects(contentId, buildResult.projectDir, 2);

  return { queued: true, jobId: job.id, projectDir: buildResult.projectDir, specFile: buildResult.specFile };
}

/**
 * Group a flat array of word objects into per-scene groups based on scene timing windows.
 * A word belongs to the scene whose window contains its start time.
 *
 * @param {Array<{text:string,start:number,end:number}>} words
 * @param {Array<{sceneId:string,start:number,end:number}>} sceneTimings
 * @returns {Array<{sceneId:string,words:Array<{text:string,start:number,end:number}>}>}
 */
function groupWordsByScene(words, sceneTimings) {
  if (!sceneTimings.length) return [];
  const result = sceneTimings.map((sc) => ({ sceneId: sc.sceneId, words: [] }));
  for (const w of words) {
    // Assign to the scene whose window contains this word's start time
    const sceneIndex = sceneTimings.findIndex((sc, i) => {
      const next = sceneTimings[i + 1];
      return w.start >= sc.start && (next ? w.start < next.start : true);
    });
    if (sceneIndex >= 0) result[sceneIndex].words.push(w);
  }
  return result.filter((r) => r.words.length > 0);
}

// ---------------------------------------------------------------------------
// registerAnimatedRender — attach route to the Express-compatible router
// ---------------------------------------------------------------------------

export function registerAnimatedRender(router, ctx) {
  // ctx exposes getSettings (not settings()) — H2 fix.
  // _rigConfig and _outDir in ctx allow test injection without touching the HTTP layer.
  const { db, getSettings, _rigConfig = null, _outDir = null } = ctx;

  // GET /api/presenter/animated/status
  // Returns the animated presenter configuration state (read-only paths from local-tools.json).
  // Used by the Setup UI to show read-only rig / rhubarb path cards without exposing full paths.
  router.get('/api/presenter/animated/status', (_req, res) => {
    const tools = localTools();
    const rigDir = tools.animatedRigDir || null;
    const rhubarbPath = tools.animatedRhubarbPath || null;
    const gsapPath = tools.animatedGsapPath || null;
    ok(res, {
      configured: Boolean(rigDir),
      rigDir: rigDir ? path.basename(rigDir) : null,
      rhubarbPath: rhubarbPath ? path.basename(rhubarbPath) : null,
      gsapPath: gsapPath ? path.basename(gsapPath) : null,
    });
  });

  // Laptop-only: phone.js PHONE_BLOCKED keeps phones out; inline check is defence-in-depth.
  router.post('/api/content/:id/animated-render', async (req, res, params) => {
    if (req.viaPhone) throw new AppError('laptop_only', 'Do this on the laptop.', { status: 403 });
    const r = await enqueueAnimatedRender(db, getSettings(), params.id, { _rigConfig, _outDir });
    // L1: strip absolute filesystem paths from the HTTP response; they are in the job payload (DB only).
    ok(res, { queued: r.queued, jobId: r.jobId }, 202);
  });
}
