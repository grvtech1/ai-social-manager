// Phase 1–6 + 3B: Series API for the AI-andar-se reel episodes.
// allowed: ".overrides" here are riso take choices (unit -> seed), not the QC override column (privacy grep in qc-override.test.js).
// All /api/riso/* routes answer 409 when settings.risoReels.enabled is false.
// Write routes (POST) are laptop-only: they check req.viaPhone and refuse with 403.
//
//   GET  /api/riso/status             setup check: enabled flag, workDirSet/reelsRootReady booleans
//   GET  /api/riso/episodes           registered episodes (with derived stage) + addable folders
//   POST /api/riso/episodes           {reel} register an episode by folder name
//   GET  /api/riso/episodes/:id       one episode: steps, ready check, next action
//   POST /api/riso/episodes/:id/timeline          enqueue riso.timeline job
//   POST /api/riso/episodes/:id/stills            enqueue riso.stills job
//   POST /api/riso/steps/:id/accept               accept a stills or pick step
//   POST /api/riso/episodes/:id/note              {text <= 2000} append to app/notes-for-claude.md
//   GET  /api/riso/steps/:id/takes                takes for a pick step
//   GET  /api/riso/steps/:id/audio/:name          audio file (allow-listed; Range support)
//   POST /api/riso/episodes/:id/pick              {style, overrides} enqueue riso.pick job
//   POST /api/riso/episodes/:id/file          enqueue riso.file job (dry or save)
//
//   POST /api/riso/episodes/:id/render        enqueue riso.render job { voiceDir }
//   GET  /api/riso/steps/:id/video            stream the render mp4 for a done render step
//   POST /api/riso/steps/:id/cancel           cancel a running render step (kills its job)
//   GET  /api/riso/engine                     active pack: sha, createdAt
//   POST /api/riso/engine/update              import HEAD engine files into a new pack
//   POST /api/riso/engine/activate            { sha } activate a pack
//
// Phone-block: POST /api/riso is in PHONE_BLOCKED (src/web/phone.js).
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { AppError, conflict, invalid, notFound } from '../core/errors.js';
import { paths } from '../config.js';
import { nowIso } from '../core/util.js';
import { localTools } from '../core/local-tools.js';
import { risoScratchBase, fromScratchRel } from '../riso/render/scratch-paths.js';
import { ok, readJson, serveFile } from './http.js';
import { reelsProjectsRoot } from './reels-paths.js';
import { registerRisoContent } from './api-riso-content.js';
import { closeIfDead, hasGuessedTiming } from '../riso/from-content/start.js';
import { sendRefusal, sentOf, videoOfReel, videoRefusal } from '../riso/file/script-reel.js';
import { discoverEpisodes } from '../riso/episode/discover.js';
import { checkReadiness } from '../riso/episode/readiness.js';
import { isAllowedAudioName } from '../riso/pick/run-picker.js';
import { readTakes, buildTakesUI } from '../riso/pick/takes-read.js';
import { safeParseEpisodeManifest } from '../riso/episode/manifest-schema.js';
import { insertEpisode, getEpisodeById, getEpisodeByReelRel, listEpisodes, listStepsForEpisode, getStepById, insertVoiceStep, withStaleFlags, getLiveStep, restoreVoiceStep } from '../riso/steps-store.js';
import { getActivePack, activatePack, importPack } from '../riso/engine/pack.js';
import { enqueue, cancelJob } from '../jobs/queue.js';
// Phase 6: voice run routes
import { readManifest } from '../riso/from-content/folder.js';
import { queueRisoVoiceRun, cancelRisoVoiceRun, getRisoVoiceRun, savedKaggleOwners } from '../riso/voice/launch.js';
import { activeVoiceRunCount } from '../riso/voice/slots.js';
// Phase 7: cleanup + disk band
import { diskBand } from '../riso/cleanup.js';
import { freeMBOf } from '../reels/engine-disk.js';

const DISABLED_MSG = 'Turn on Riso reels in Settings first.';
const HEX12_RE = /^[0-9a-f]{12}$/;
const VOICE_DIR_RE = /^vo_[A-Za-z0-9_-]{1,40}$/;

/** Stage labels matching the STRINGS.series.stages keys on the front end. */
const STAGE_LABELS = {
  waiting: 'Waiting for Claude',
  script_ready: 'Script ready',
  pick_ready: 'Pick rules ready',
  voice_ready: 'Voice done',
  timeline_ready: 'Timeline built',
  filed: 'Filed (draft)',
  manifest_invalid: 'Manifest invalid',
};

const PickBodySchema = z.object({
  style: z.string().regex(/^[a-z]{1,20}$/).optional(),
  overrides: z.record(z.string().regex(/^u\d{1,5}[a-z]?$/, 'unit ids look like u600 or u600b'),
    z.number().int().min(0).max(2 ** 31 - 1))
    .refine((o) => Object.keys(o).length <= 64, 'at most 64 overrides')
    .optional(),
}).strict();

const VoiceBodySchema = z.object({
  account: z.string().optional(),
  seeds: z.array(z.number().int().min(0)).min(1).max(16).optional(),
}).strict();

/** opts are for tests: _reelsRoot overrides the default reels root; _risoWorkDir overrides localTools().risoWorkDir. */
export function registerRiso(router, ctx, opts = {}) {
  const { db, getSettings, secrets, worker } = ctx;
  const root = () => opts._reelsRoot ?? reelsProjectsRoot();
  const workDir = () => opts._risoWorkDir ?? localTools().risoWorkDir ?? null;

  const requireEnabled = () => {
    if (!getSettings().risoReels?.enabled) {
      throw new AppError('riso_disabled', DISABLED_MSG, { status: 409, hint: 'Settings → Riso reels.' });
    }
  };

  const laptopOnly = (req) => {
    if (req.viaPhone) {
      throw new AppError('laptop_only', 'Do this on the laptop: Riso reels read and write local episode files there.', { status: 403 });
    }
  };

  /** Returns true when `child` is strictly inside `parent` after realpath resolution. */
  const strictlyInside = (parent, child) => {
    const fold = process.platform === 'win32' ? (s) => s.toLowerCase() : (s) => s;
    const rel = path.relative(fold(parent), fold(child));
    return rel !== '' && rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
  };

  /**
   * Derive the stage and stageLabel for a registered episode by running the readiness check.
   * Returns { stage, stageLabel } or { stage: 'waiting', stageLabel } when readiness cannot run.
   */
  const deriveEpisodeStage = (episode) => {
    const reelRoot = root();
    if (!reelRoot) return { stage: 'waiting', stageLabel: STAGE_LABELS.waiting };
    let realRoot;
    try { realRoot = fs.realpathSync.native(reelRoot); } catch { return { stage: 'waiting', stageLabel: STAGE_LABELS.waiting }; }
    const reelDir = path.join(realRoot, episode.reel_rel);
    let realReel;
    try { realReel = fs.realpathSync.native(reelDir); } catch { return { stage: 'waiting', stageLabel: STAGE_LABELS.waiting }; }
    if (!strictlyInside(realRoot, realReel)) return { stage: 'waiting', stageLabel: STAGE_LABELS.waiting };
    try {
      const raw = JSON.parse(fs.readFileSync(path.join(realReel, 'episode.json'), 'utf8'));
      const result = safeParseEpisodeManifest(raw);
      if (!result.success) return { stage: 'manifest_invalid', stageLabel: STAGE_LABELS.manifest_invalid };
      const readiness = checkReadiness(realReel, result.data);
      return { stage: readiness.stage, stageLabel: STAGE_LABELS[readiness.stage] ?? readiness.stage };
    } catch {
      return { stage: 'waiting', stageLabel: STAGE_LABELS.waiting };
    }
  };

  registerRisoContent(router, { db, requireEnabled, laptopOnly, root });

  /** { contentId, versionId } of a reel made from a video's script, else null. */
  const videoFor = (episode) => (root() ? videoOfReel(path.join(root(), episode.reel_rel)) : null);

  /** What the desk says about that video: why the reel cannot go into it, and whether this version already has it. */
  const videoStateOf = (episode) => {
    const video = videoFor(episode);
    if (!video) return null;
    const refusal = videoRefusal(db, video);
    return {
      contentId: video.contentId,
      refusal: refusal ? { code: refusal.code, message: refusal.message } : null,
      sent: sentOf(db, episode.id, video.contentId),
    };
  };

  // ---- GET /api/riso/status ----
  router.get('/api/riso/status', async (req, res) => {
    requireEnabled();
    const tools = localTools();
    const resolvedWorkDir = workDir();
    const workDirSet = Boolean(resolvedWorkDir && (() => { try { return fs.statSync(resolvedWorkDir).isDirectory(); } catch { return false; } })());
    const reelRoot = root();
    const reelsRootReady = Boolean(reelRoot && (() => { try { return fs.statSync(reelRoot).isDirectory(); } catch { return false; } })());
    // Phase 7: disk band
    const scratchBase = risoScratchBase(tools);
    let disk = null;
    try {
      const scratchFreeGB = scratchBase ? Math.round(freeMBOf(scratchBase) / 1024 * 100) / 100 : null;
      const workFreeGB = resolvedWorkDir ? Math.round(freeMBOf(resolvedWorkDir) / 1024 * 100) / 100 : null;
      const bandMB = scratchFreeGB !== null ? scratchFreeGB * 1024 : (workFreeGB !== null ? workFreeGB * 1024 : null);
      disk = {
        scratchFreeGB,
        workFreeGB,
        band: bandMB !== null ? diskBand(bandMB) : 'ok',
      };
    } catch { /* disk check optional — does not block status */ }
    ok(res, { enabled: true, workDirSet, reelsRootReady, disk });
  });

  // ---- GET /api/riso/episodes ----
  router.get('/api/riso/episodes', async (req, res) => {
    requireEnabled();
    const episodes = listEpisodes(db);
    const registeredRels = new Set(episodes.map((e) => e.reel_rel));
    // Derive stage for each registered episode
    const episodesWithStage = episodes.map((ep) => {
      const { stage, stageLabel } = deriveEpisodeStage(ep);
      return Object.freeze({ ...ep, stage, stageLabel, videoId: videoFor(ep)?.contentId ?? ep.content_id ?? null });
    });
    // Also find addable folders (have episode.json, not yet registered)
    const discovered = await discoverEpisodes(root());
    const addable = discovered.filter((d) => !registeredRels.has(d.reel_rel)).map((d) => ({
      reel_rel: d.reel_rel,
      manifest: d.manifest,
    }));
    ok(res, { episodes: episodesWithStage, addable });
  });

  // ---- POST /api/riso/episodes ----
  router.post('/api/riso/episodes', async (req, res) => {
    requireEnabled();
    laptopOnly(req);
    const body = await readJson(req);
    const reel = body?.reel;
    if (typeof reel !== 'string' || !reel.trim()) throw invalid('reel name is required');

    // Safety: reel must be a simple folder name, no path separators, no ..
    if (reel.includes('/') || reel.includes('\\') || reel === '..' || reel.startsWith('.')) {
      throw invalid('reel must be a folder name, not a path');
    }

    const reelRoot = root();
    if (!reelRoot) throw invalid('Riso reels root is not configured');

    const reelDir = path.join(reelRoot, reel);
    // Verify the folder exists and is strictly inside root
    let realRoot;
    let realReel;
    try { realRoot = fs.realpathSync.native(reelRoot); } catch { throw invalid('Riso reels root does not exist'); }
    try { realReel = fs.realpathSync.native(reelDir); } catch { throw invalid(`Reel folder '${reel}' does not exist`); }
    const rel = path.relative(realRoot.toLowerCase(), realReel.toLowerCase());
    if (rel === '' || rel === '..' || rel.startsWith('..') || path.isAbsolute(rel)) {
      throw invalid('Reel folder must be inside the reels root');
    }
    if (!fs.statSync(realReel).isDirectory()) throw invalid('Reel path is not a directory');

    // Discover validates the schema (using discoverEpisodes which does safeParseEpisodeManifest)
    const discovered = await discoverEpisodes(reelRoot);
    const entry = discovered.find((d) => d.reel_rel === reel);
    if (!entry) throw invalid(`episode.json in '${reel}' is not valid — check the schema`);

    // Dedup: refuse if already registered
    const existing = getEpisodeByReelRel(db, reel);
    if (existing) throw conflict(`Episode '${reel}' is already registered (id: ${existing.id})`, 'Open it from the Series list.');

    const episode = insertEpisode(db, {
      reelRel: reel,
      series: entry.manifest.series,
      number: entry.manifest.number,
      title: entry.manifest.title,
      manifestSha: entry.manifest_sha,
    });

    ok(res, { episode });
  });

  // ---- GET /api/riso/episodes/:id ----
  router.get('/api/riso/episodes/:id', async (req, res, params) => {
    requireEnabled();
    const episode = getEpisodeById(db, params.id);
    if (!episode) throw notFound('Episode');

    restoreVoiceStep(db, episode.id);
    const rawSteps = listStepsForEpisode(db, episode.id).map((step) => closeIfDead(db, step));
    const steps = withStaleFlags(rawSteps);

    // Run the ready check if the reel folder is accessible and root is set
    let readiness = null;
    const reelRoot = root();
    if (reelRoot) {
      try {
        const realRoot = fs.realpathSync.native(reelRoot);
        const reelDir = path.join(realRoot, episode.reel_rel);
        const realReel = fs.realpathSync.native(reelDir);
        // Require reel dir to be strictly inside root
        if (strictlyInside(realRoot, realReel)) {
          const raw = JSON.parse(fs.readFileSync(path.join(realReel, 'episode.json'), 'utf8'));
          const result = safeParseEpisodeManifest(raw);
          if (!result.success) {
            readiness = Object.freeze({ stage: 'manifest_invalid', scriptLines: 0, unitCount: 0, checks: Object.freeze([]) });
          } else {
            readiness = checkReadiness(realReel, result.data);
          }
        }
      } catch {
        readiness = null; // reel folder gone, unreadable, or root not on disk
      }
    }

    // The unfinished voice run, so the page can offer Cancel after a reload (its step has no result yet).
    const activeVoiceRunId = db.get(
      "SELECT id FROM riso_voice_runs WHERE episode_id = ? AND status NOT IN ('done','failed','cancelled') ORDER BY created_at DESC LIMIT 1",
      episode.id,
    )?.id ?? null;

    ok(res, { episode, steps, readiness, activeVoiceRunId, video: videoStateOf(episode) });
  });

  // ---- POST /api/riso/episodes/:id/file ----
  // Enqueue a riso.file job (dry or save). Laptop only; flag-gated.
  router.post('/api/riso/episodes/:id/file', async (req, res, params) => {
    requireEnabled();
    laptopOnly(req);

    const episode = getEpisodeById(db, params.id);
    if (!episode) throw notFound('Episode');

    const body = await readJson(req);
    const mode = body?.mode;
    if (mode !== 'dry' && mode !== 'save') {
      throw invalid('mode must be "dry" or "save"');
    }

    // A reel made from a script goes straight back into its video: say no here, in his words, not later in a job log.
    const video = videoFor(episode);
    if (video && mode === 'save') {
      const sending = db.get("SELECT 1 FROM jobs WHERE type = 'riso.file' AND status IN ('queued', 'running') AND payload_json->>'$.episodeId' = ?", episode.id);
      if (sending) throw conflict('This reel is already being sent to Check.');
      const refusal = sendRefusal(db, episode.id, video);
      if (refusal) throw refusal;
    }

    const job = enqueue(db, {
      type: 'riso.file',
      payload: { episodeId: params.id, mode },
      maxAttempts: 1,
    });

    ok(res, { jobId: job.id, episodeId: params.id, mode });
  });

  // ---- POST /api/riso/episodes/:id/timeline ----
  // Enqueue a riso.timeline job. Laptop only; flag-gated.
  // Refuses a second active timeline job for the same episode.
  router.post('/api/riso/episodes/:id/timeline', async (req, res, params) => {
    requireEnabled();
    laptopOnly(req);
    const episode = getEpisodeById(db, params.id);
    if (!episode) throw notFound('Episode');

    // Refuse if there is already an active timeline job for this episode
    const activeCheck = db.get(
      "SELECT j.id FROM jobs j JOIN riso_steps s ON j.payload_json->>'$.stepId' = s.id WHERE s.episode_id = ? AND s.kind = 'timeline' AND j.status IN ('queued','running') LIMIT 1",
      episode.id,
    );
    if (activeCheck) throw conflict('A timeline build is already running for this episode', 'Wait for it to finish or cancel it first.');

    // Insert the step (queued), then enqueue the job
    const { insertStep, getLiveStep } = await import('../riso/steps-store.js');
    const { getActivePack } = await import('../riso/engine/pack.js');
    const { paths } = await import('../config.js');

    const activePack = getActivePack(paths.data);
    const engineSha = activePack?.sha12 ?? 'none';

    // Rule 4: parent must be the accepted pick step
    const pickStep = getLiveStep(db, episode.id, 'pick');
    if (!pickStep || pickStep.status !== 'accepted') {
      throw conflict('Pick the takes and accept the narration first.', 'Go to Takes, run Pick, then accept a narration.');
    }
    const pickResult = pickStep.result_json ? JSON.parse(pickStep.result_json) : {};
    if (!pickResult.voiceDir) {
      throw conflict('Pick result has no voice folder. Run the pick job again.', 'Go to Takes and run Pick.');
    }

    // A simple input key: pick step id + engine sha (full snapshot key is computed inside the job)
    const inputKey = `tl:${pickStep.id}:${engineSha}`;
    const step = insertStep(db, {
      episodeId: episode.id,
      kind: 'timeline',
      status: 'queued',
      parentId: pickStep.id,
      inputKey,
      engineSha,
    });

    const job = enqueue(db, {
      type: 'riso.timeline',
      payload: { stepId: step.id },
      maxAttempts: 1,
    });

    ok(res, { jobId: job.id, stepId: step.id, episodeId: episode.id });
  });

  // ---- POST /api/riso/episodes/:id/stills ----
  // Enqueue a riso.stills job. Laptop only; flag-gated.
  router.post('/api/riso/episodes/:id/stills', async (req, res, params) => {
    requireEnabled();
    laptopOnly(req);
    const episode = getEpisodeById(db, params.id);
    if (!episode) throw notFound('Episode');

    const { insertStep, getLiveStep, getStepById } = await import('../riso/steps-store.js');
    const { getActivePack } = await import('../riso/engine/pack.js');
    const { paths } = await import('../config.js');

    const activePack = getActivePack(paths.data);
    const engineSha = activePack?.sha12 ?? 'none';
    const tlStep = getLiveStep(db, episode.id, 'timeline');
    if (!tlStep || !['done', 'accepted'].includes(tlStep.status)) {
      throw conflict('No completed timeline step. Build the timeline first.', 'Go to Timing and build the timeline.');
    }

    const inputKey = `stills:${tlStep.id}:${engineSha}`;
    const step = insertStep(db, {
      episodeId: episode.id,
      kind: 'stills',
      status: 'queued',
      parentId: tlStep.id,
      inputKey,
      engineSha,
    });

    const job = enqueue(db, {
      type: 'riso.stills',
      payload: { stepId: step.id },
      maxAttempts: 1,
    });

    ok(res, { jobId: job.id, stepId: step.id, episodeId: episode.id });
  });

  // ---- POST /api/riso/steps/:id/accept ----
  // Accept a stills or pick step (his "Stills look right" / "Use this narration").
  router.post('/api/riso/steps/:id/accept', async (req, res, params) => {
    requireEnabled();
    laptopOnly(req);
    const { getStepById, updateStep } = await import('../riso/steps-store.js');
    const step = getStepById(db, params.id);
    if (!step) throw notFound('Step');
    if (!['stills', 'pick'].includes(step.kind)) {
      throw invalid('Only stills or pick steps can be accepted');
    }
    if (hasGuessedTiming(step)) throw conflict('These pictures use a guessed timing. Make the voice first.');
    if (step.status !== 'done') {
      throw conflict(`Cannot accept a step with status '${step.status}'`, 'The step must be done first.');
    }

    // Mark any older live step of the same kind as superseded
    const { listStepsForEpisode } = await import('../riso/steps-store.js');
    const others = listStepsForEpisode(db, step.episode_id).filter(
      (s) => s.id !== step.id && s.kind === step.kind && !['failed', 'cancelled', 'superseded'].includes(s.status),
    );
    for (const old of others) {
      updateStep(db, old.id, { status: 'superseded' });
    }

    updateStep(db, step.id, { status: 'accepted' });
    ok(res, { stepId: step.id, status: 'accepted' });
  });

  // ---- POST /api/riso/episodes/:id/note ----
  // Append a note to reels/<reel>/app/notes-for-claude.md. Sanitised; max 2000 chars.
  router.post('/api/riso/episodes/:id/note', async (req, res, params) => {
    requireEnabled();
    laptopOnly(req);
    const episode = getEpisodeById(db, params.id);
    if (!episode) throw notFound('Episode');

    const body = await readJson(req);
    const text = typeof body?.text === 'string' ? body.text.trim() : '';
    if (!text) throw invalid('Note text is required');
    if (text.length > 2000) throw invalid('Note text must be at most 2000 characters');

    const reelRoot = root();
    if (!reelRoot) throw invalid('Riso reels root is not configured');
    let realRoot;
    try { realRoot = fs.realpathSync.native(reelRoot); } catch { throw invalid('Riso reels root does not exist'); }
    const reelDir = path.join(realRoot, episode.reel_rel);
    let realReel;
    try { realReel = fs.realpathSync.native(reelDir); } catch { throw notFound('Reel folder'); }
    if (!strictlyInside(realRoot, realReel)) throw invalid('Reel path escapes root');

    const appDir = path.join(realReel, 'app');
    fs.mkdirSync(appDir, { recursive: true });
    const notesFile = path.join(appDir, 'notes-for-claude.md');
    // Strict path: notes file must stay inside app/
    const realNotes = path.resolve(notesFile);
    if (!strictlyInside(realReel, realNotes)) throw invalid('Notes path escapes reel folder');

    const stamp = nowIso();
    fs.appendFileSync(notesFile, `\n## Note ${stamp}\n\n${text}\n`, 'utf8');
    ok(res, { saved: true, stamp });
  });

  // ---- GET /api/riso/steps/:id/takes ----
  // Returns the takes for a pick step (asr.json data + picks + must-hear status).
  router.get('/api/riso/steps/:id/takes', async (req, res, params) => {
    requireEnabled();
    const { getStepById } = await import('../riso/steps-store.js');
    const step = getStepById(db, params.id);
    if (!step) throw notFound('Step');
    if (step.kind !== 'pick') throw invalid('Only pick steps have takes');

    const episode = db.get('SELECT * FROM riso_episodes WHERE id = ?', step.episode_id);
    if (!episode) throw notFound('Episode');

    const reelRoot = root();
    if (!reelRoot) throw invalid('Riso reels root is not configured');
    let realRoot;
    try { realRoot = fs.realpathSync.native(reelRoot); } catch { throw invalid('Riso reels root does not exist'); }
    const reelDir = path.join(realRoot, episode.reel_rel);
    let realReel;
    try { realReel = fs.realpathSync.native(reelDir); } catch { throw notFound('Reel folder'); }
    if (!strictlyInside(realRoot, realReel)) throw invalid('Reel path escapes root');

    // Find the voice run dir from the parent voice step
    const voiceStep = step.parent_id ? db.get('SELECT * FROM riso_steps WHERE id = ?', step.parent_id) : null;
    const voiceResult = voiceStep?.result_json ? JSON.parse(voiceStep.result_json) : {};
    const runDir = voiceResult.runDir;
    const tools = localTools();
    const voiceDataBase = tools.risoWorkDir ? path.join(tools.risoWorkDir, 'voice-data') : null;
    const runDirAbs = runDir && voiceDataBase ? path.join(voiceDataBase, runDir) : null;

    if (!runDirAbs || !fs.existsSync(runDirAbs)) {
      ok(res, { takes: [], missing: [] });
      return;
    }

    const takesData = readTakes(runDirAbs);
    if (!takesData.ok) throw new AppError('riso_takes_error', takesData.error);

    // Load must rules from pick.json
    const pickCfgPath = path.join(realReel, 'voice', 'pick.json');
    let mustRegexes = {};
    if (fs.existsSync(pickCfgPath)) {
      try {
        const cfg = JSON.parse(fs.readFileSync(pickCfgPath, 'utf8'));
        for (const [unit, patterns] of Object.entries(cfg.must ?? {})) {
          mustRegexes[unit] = patterns.map((p) => { try { return new RegExp(p); } catch { return null; } }).filter(Boolean);
        }
      } catch { /* ignore */ }
    }

    // Find the picks file from the step result
    const stepResult = step.result_json ? JSON.parse(step.result_json) : {};
    const picksRel = stepResult.picksFile;
    const picksAbs = picksRel ? path.join(realReel, picksRel) : null;

    const takesUI = buildTakesUI(takesData.units, picksAbs, mustRegexes);
    const missing = takesUI.filter((u) => u.missing).map((u) => u.unitId);

    ok(res, { takes: takesUI, missing });
  });

  // ---- GET /api/riso/steps/:id/audio/:name ----
  // Serve an audio file from the voice-data run dir. Allow-listed names only; Range support.
  router.get('/api/riso/steps/:id/audio/:name', async (req, res, params) => {
    requireEnabled();
    // Allow-list: only v_<unit>_s<seed>.wav and vo.wav
    if (!isAllowedAudioName(params.name)) {
      throw invalid('Audio file name is not allowed. Only v_<unit>_s<seed>.wav and vo.wav are served.');
    }

    const { getStepById } = await import('../riso/steps-store.js');
    const step = getStepById(db, params.id);
    if (!step) throw notFound('Step');
    if (step.kind !== 'pick') throw invalid('Only pick steps serve audio');

    const episode = db.get('SELECT * FROM riso_episodes WHERE id = ?', step.episode_id);
    if (!episode) throw notFound('Episode');

    const voiceStep = step.parent_id ? db.get('SELECT * FROM riso_steps WHERE id = ?', step.parent_id) : null;
    const voiceResult = voiceStep?.result_json ? JSON.parse(voiceStep.result_json) : {};
    const runDir = voiceResult.runDir;
    const risoWork = workDir();
    const voiceDataBase = risoWork ? path.join(risoWork, 'voice-data') : null;

    if (!runDir || !voiceDataBase) throw notFound('Voice run directory not configured');

    const runDirAbs = path.join(voiceDataBase, runDir);
    // Validate runDirAbs stays inside the work folder (no path traversal)
    const realWork = fs.realpathSync.native(risoWork);
    let realRun;
    try { realRun = fs.realpathSync.native(runDirAbs); } catch { throw notFound('Voice run folder'); }
    if (!strictlyInside(realWork, realRun)) throw invalid('Run dir escapes work folder');

    const audioPath = path.join(realRun, params.name);
    // Strictly inside the run dir
    const realAudio = path.resolve(audioPath);
    if (!strictlyInside(realRun, realAudio)) throw invalid('Audio path escapes run folder');
    let stat;
    try { stat = fs.lstatSync(realAudio); } catch { throw notFound(`Audio file '${params.name}'`); }
    if (stat.isSymbolicLink() || !stat.isFile()) throw invalid('Audio file must be a plain file.');
    const total = stat.size;
    const rangeHeader = req.headers?.range;

    // A file that is locked or removed after the size check must end this answer, never crash the app.
    const send = (opts) => {
      const stream = fs.createReadStream(realAudio, opts);
      stream.on('error', () => { try { res.destroy(); } catch { /* already closed */ } });
      stream.pipe(res);
    };

    if (rangeHeader) {
      const m = /^bytes=(\d*)-(\d*)$/.exec(String(rangeHeader).trim());
      if (m && (m[1] || m[2])) {
        let start, end;
        if (!m[1]) { start = Math.max(0, total - parseInt(m[2], 10)); end = total - 1; } // suffix range: last N bytes
        else { start = parseInt(m[1], 10); end = m[2] ? Math.min(parseInt(m[2], 10), total - 1) : total - 1; }
        if (!(start <= end && end < total)) {
          res.writeHead(416, { 'Content-Range': `bytes */${total}` });
          res.end();
          return;
        }
        res.writeHead(206, {
          'Content-Range': `bytes ${start}-${end}/${total}`,
          'Accept-Ranges': 'bytes',
          'Content-Length': String(end - start + 1),
          'Content-Type': 'audio/wav',
        });
        send({ start, end });
        return;
      }
    }

    res.writeHead(200, {
      'Content-Length': String(total),
      'Content-Type': 'audio/wav',
      'Accept-Ranges': 'bytes',
    });
    send({});
  });

  // ---- POST /api/riso/episodes/:id/pick ----
  // Enqueue a riso.pick job with optional style and owner overrides.
  router.post('/api/riso/episodes/:id/pick', async (req, res, params) => {
    requireEnabled();
    laptopOnly(req);
    const episode = getEpisodeById(db, params.id);
    if (!episode) throw notFound('Episode');

    // Overrides become 'force' seeds in pick.py's config: unit ids like u600 / u600b, whole-number seeds, at most 64.
    const parsed = PickBodySchema.safeParse((await readJson(req)) ?? {});
    if (!parsed.success) throw invalid('Invalid pick body: ' + parsed.error.issues.map((i) => i.message).join(', '));
    const overrides = parsed.data.overrides ?? {};
    const style = parsed.data.style ?? 'lively';

    const { insertStep, getLiveStep } = await import('../riso/steps-store.js');
    const { getActivePack } = await import('../riso/engine/pack.js');
    const { paths } = await import('../config.js');

    const activePack = getActivePack(paths.data);
    const engineSha = activePack?.sha12 ?? 'none';
    const voiceStep = getLiveStep(db, episode.id, 'voice');
    if (!voiceStep) throw conflict('No accepted voice step. Accept a voice run first.', 'Go to Voice and accept a run.');

    const inputKey = `pick:${voiceStep.id}:${engineSha}:${JSON.stringify(overrides)}`;
    // The same choice made before steps aside: going back to it is a new choice, not an error of the one-live-step rule.
    db.run("UPDATE riso_steps SET status = 'superseded' WHERE episode_id = ? AND kind = 'pick' AND input_key = ? AND status IN ('done', 'accepted')", episode.id, inputKey);
    const step = insertStep(db, {
      episodeId: episode.id,
      kind: 'pick',
      status: 'queued',
      parentId: voiceStep.id,
      inputKey,
      engineSha,
    });

    const job = enqueue(db, {
      type: 'riso.pick',
      payload: { stepId: step.id, overrides, style },
      maxAttempts: 1,
    });

    ok(res, { jobId: job.id, stepId: step.id, episodeId: episode.id });
  });

  // ---- POST /api/riso/episodes/:id/voice ----
  // Queue a Kaggle voice run for a riso episode. Laptop only; flag-gated.
  // Body: { account?: string, seeds?: number[] }
  // Refused when: flag off, slots full, token missing, account unsaved, overBudget.
  router.post('/api/riso/episodes/:id/voice', async (req, res, params) => {
    requireEnabled();
    laptopOnly(req);

    const episode = getEpisodeById(db, params.id);
    if (!episode) throw notFound('Episode');

    const raw = await readJson(req);
    const parsed = VoiceBodySchema.safeParse(raw ?? {});
    if (!parsed.success) throw invalid('Invalid voice run request: ' + parsed.error.issues.map((i) => i.message).join(', '));
    const { account, seeds } = parsed.data;

    // Load voice units from the episode's voice/job-inputs/units_v1.json.
    const reelRoot = root();
    if (!reelRoot) throw invalid('Riso reels root is not configured');
    const unitsPath = path.join(reelRoot, episode.reel_rel, 'voice', 'job-inputs', 'units_v1.json');
    let units = [];
    try {
      const raw2 = JSON.parse(fs.readFileSync(unitsPath, 'utf8'));
      units = Array.isArray(raw2) ? raw2 : (raw2.units ?? []);
    } catch {
      throw invalid('Voice units file not found (voice/job-inputs/units_v1.json). Has Claude written the voice units?');
    }

    // queueRisoVoiceRun creates the voice step and run in one transaction.
    const result = queueRisoVoiceRun(db, getSettings(), secrets, {
      episodeId: episode.id,
      contentId: readManifest(path.join(reelRoot, episode.reel_rel))?.contentId,
      units,
      account: account ?? null,
      seeds: seeds ?? null,
    });

    ok(res, { runId: result.runId, stepId: result.stepId, episodeId: episode.id });
  });

  // ---- POST /api/riso/episodes/:id/voice/local ----
  // Register local takes (already in voice-data/) as a done voice step. Laptop only; flag-gated.
  // Body: { runDir: string } — basename of the folder under <risoWorkDir>/voice-data/.
  // runDir must match /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/, be a real directory (not a symlink),
  // be directly under voice-data/, and contain asr.json.
  router.post('/api/riso/episodes/:id/voice/local', async (req, res, params) => {
    requireEnabled();
    laptopOnly(req);

    const episode = getEpisodeById(db, params.id);
    if (!episode) throw notFound('Episode');

    const LocalSchema = z.object({ runDir: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/) }).strict();
    const raw = await readJson(req);
    const parsed = LocalSchema.safeParse(raw ?? {});
    if (!parsed.success) throw invalid('Invalid local voice body: ' + parsed.error.issues.map((i) => i.message).join(', '));
    const { runDir } = parsed.data;

    const risoWork = workDir();
    if (!risoWork) throw invalid('risoWorkDir is not configured in local-tools.json.');

    const voiceDataDir = path.join(risoWork, 'voice-data');
    const runPath = path.join(voiceDataDir, runDir);

    // Security: lstat to refuse symlinks, then realpath containment check.
    let stat;
    try { stat = fs.lstatSync(runPath); } catch { throw invalid(`Run folder '${runDir}' not found in voice-data/.`); }
    if (stat.isSymbolicLink()) throw invalid('Run folder must not be a symbolic link.');
    if (!stat.isDirectory()) throw invalid(`'${runDir}' is not a folder.`);

    let realVoiceData, realRun;
    try { realVoiceData = fs.realpathSync.native(voiceDataDir); } catch { throw invalid('voice-data directory is not accessible.'); }
    try { realRun = fs.realpathSync.native(runPath); } catch { throw invalid('Run folder realpath failed.'); }
    const rel = path.relative(realVoiceData, realRun);
    if (!rel || rel === '..' || rel.startsWith('..') || path.isAbsolute(rel) || rel.includes(path.sep)) {
      throw invalid('Run folder must be directly inside voice-data/.');
    }

    // LOW 8: Refuse if a Kaggle voice run is already active for this episode.
    const activeRun = db.get(
      "SELECT id FROM riso_voice_runs WHERE episode_id = ? AND status IN ('queued','uploading','running','downloading')",
      episode.id,
    );
    if (activeRun) throw new AppError('kaggle_run_active', 'A Kaggle voice run is already active for this episode. Cancel it before importing local takes.', { status: 409 });
    // Must hold asr.json.
    try { fs.accessSync(path.join(realRun, 'asr.json')); } catch {
      throw invalid('Run folder must contain asr.json — is this a completed voice run?');
    }
    // The folder must be named exactly as asked (Windows matches names in any case; the database does not).
    if (path.basename(realRun) !== runDir) throw invalid('Type the run folder name exactly as it is on disk.');
    // LOW 8: a folder the app downloaded itself must hold .app-run.json, the marker collect writes last, so a broken
    // download is never used. collect downloads into voice-data/<run id> (rvr_...), so the run is found by its id
    // (or its Kaggle run name), in any case; a folder named like an app run but with no row is treated as one too.
    // Takes made outside the app (the outside launcher's voice-data runs, e.g. ep4-v1) never have that marker.
    const appRun = db.get(
      'SELECT id, episode_id FROM riso_voice_runs WHERE id = ? COLLATE NOCASE OR run_name = ? COLLATE NOCASE',
      runDir, runDir,
    );
    if (appRun || /^rvr_/i.test(runDir)) {
      if (appRun && appRun.episode_id !== episode.id) throw invalid('This voice run belongs to another episode.');
      try { fs.accessSync(path.join(realRun, '.app-run.json')); } catch {
        throw invalid('This app voice run did not finish downloading. Run the voice run again.');
      }
    }

    // Insert the done voice step in a transaction (supersedes any existing live voice step).
    const step = db.tx(() => insertVoiceStep(db, {
      episodeId: episode.id,
      inputKey: `voice:local:${runDir}`,
      status: 'done',
      result: { runDir, source: 'local' },
    }));

    ok(res, { stepId: step.id, episodeId: episode.id, runDir });
  });

  // ---- POST /api/riso/voice/:runId/cancel ----
  router.post('/api/riso/voice/:runId/cancel', async (req, res, params) => {
    requireEnabled();
    laptopOnly(req);
    const run = cancelRisoVoiceRun(db, params.runId);
    ok(res, { runId: run.id, status: run.status });
  });

  // ---- GET /api/riso/voice/accounts ----
  // Returns the list of Kaggle accounts available for voice runs.
  // His account (slot 1) is always first if saved; brothers only if saved and known.
  // Never returns token values.
  router.get('/api/riso/voice/accounts', async (req, res) => {
    requireEnabled();
    laptopOnly(req);
    const settings = getSettings();
    const known = savedKaggleOwners(db, secrets);
    const runsInUse = activeVoiceRunCount(db);
    const max = settings.risoReels?.maxKaggleVoiceRuns ?? 2;
    ok(res, {
      accounts: known.map((k) => ({ owner: k.owner, slot: k.slot, isDefault: k.slot === 1 })),
      runsInUse,
      maxRuns: max,
      slotsAvailable: runsInUse < max,
    });
  });

  // ---- POST /api/riso/episodes/:id/render ----
  // Enqueue a riso.render job. Requires { voiceDir } body. Laptop only; flag-gated.
  router.post('/api/riso/episodes/:id/render', async (req, res, params) => {
    requireEnabled();
    laptopOnly(req);
    const episode = getEpisodeById(db, params.id);
    if (!episode) throw notFound('Episode');
    const body = await readJson(req);
    const voiceDir = body?.voiceDir;
    if (!voiceDir || typeof voiceDir !== 'string') throw invalid('voiceDir is required');
    if (!VOICE_DIR_RE.test(voiceDir)) throw invalid('voiceDir must match vo_[A-Za-z0-9_-]{1,40}');
    // L7: refuse if a render is already running or queued for this episode
    const steps = listStepsForEpisode(db, params.id);
    const activeRender = steps.find((s) => s.kind === 'render' && (s.status === 'running' || s.status === 'queued'));
    // The step is made only when the job starts, so a queued render is found in the jobs table (two quick clicks).
    const queuedRender = db.get(
      "SELECT id FROM jobs WHERE type = 'riso.render' AND status IN ('queued','running') AND payload_json->>'$.episodeId' = ? LIMIT 1",
      params.id,
    );
    if (activeRender || queuedRender) throw conflict('A render is already in progress for this episode', 'Wait for it to finish or cancel it first.');
    const job = enqueue(db, {
      type: 'riso.render',
      payload: { episodeId: params.id, voiceDir },
      maxAttempts: 1,
    });
    ok(res, { jobId: job.id, episodeId: params.id, voiceDir });
  });

  // ---- GET /api/riso/steps/:id/video ----
  // Stream the mp4 for a done render step (laptop only: file is local).
  router.get('/api/riso/steps/:id/video', async (req, res, params) => {
    requireEnabled();
    laptopOnly(req);
    const step = getStepById(db, params.id);
    if (!step) throw notFound('Step');
    if (step.kind !== 'render' || step.status !== 'done') {
      throw new AppError('riso_not_ready', 'Video is not ready yet', { status: 404 });
    }
    const result = step.result_json ? JSON.parse(step.result_json) : {};
    // L4: resolve the stored outRel inside the riso scratch folder (never a stored absolute path)
    const base = risoScratchBase(localTools());
    let mp4;
    try { mp4 = path.join(fromScratchRel(base, result.outRel), 'final.mp4'); } catch {
      throw new AppError('riso_not_ready', 'Video file not found', { status: 404 });
    }
    if (!fs.existsSync(mp4)) throw new AppError('riso_not_ready', 'Video file not found', { status: 404 });
    serveFile(req, res, mp4, base); // with parts of the file, so the player can be jumped in
  });

  // ---- POST /api/riso/steps/:id/cancel ----
  // Cancel a running render step. Kills the render job.
  router.post('/api/riso/steps/:id/cancel', async (req, res, params) => {
    requireEnabled();
    laptopOnly(req);
    const step = getStepById(db, params.id);
    if (!step) throw notFound('Step');
    if (step.kind !== 'render') throw invalid('Only render steps can be cancelled');
    if (step.status !== 'running' && step.status !== 'queued') {
      throw new AppError('riso_not_running', 'Step is not running', { status: 409 });
    }
    if (!step.job_id) throw new AppError('riso_not_running', 'This render has no job to stop', { status: 409 });
    // H2a: a running job is stopped by the worker (its process tree is killed and the worker closes the row);
    // cancelJob only closes a job that has not started (it refuses a running one).
    if (!worker?.requestCancel?.(step.job_id)) {
      const job = db.get('SELECT status FROM jobs WHERE id = ?', step.job_id);
      if (job?.status === 'running') {
        // The app restarted under it: this app run has no process to stop. Its time limit ends it.
        throw new AppError('riso_not_running', 'This render is not running in this app session (the app restarted). It stops by itself at its 90-minute limit.', { status: 409 });
      }
      cancelJob(db, step.job_id);
    }
    ok(res, { cancelled: true, stepId: params.id });
  });

  // ---- GET /api/riso/engine ----
  // Return the active engine pack info.
  router.get('/api/riso/engine', async (req, res) => {
    requireEnabled();
    const tools = localTools();
    const scratchBase = tools.risoScratchDir || '';
    let activeSha = null;
    let manifest = null;
    // H1+M4c: getActivePack returns {sha12,activatedAt} or null; packs live under paths.data
    try {
      activeSha = getActivePack(paths.data)?.sha12 ?? null;
      if (activeSha) {
        const mPath = path.join(paths.data, 'riso-engine', activeSha, 'manifest.json');
        if (fs.existsSync(mPath)) manifest = JSON.parse(fs.readFileSync(mPath, 'utf8'));
      }
    } catch { /* not configured yet */ }
    ok(res, {
      activeSha,
      createdAt: manifest?.createdAt ?? null,
      fileCount: manifest?.files?.length ?? null,
      scratchConfigured: Boolean(scratchBase),
    });
  });

  // ---- POST /api/riso/engine/update ----
  // Import the latest _riso engine files into a new pack. Laptop only.
  router.post('/api/riso/engine/update', async (req, res) => {
    requireEnabled();
    laptopOnly(req);
    const tools = localTools();
    const { risoWorkDir } = tools;
    if (!risoWorkDir) throw new AppError('riso_not_configured', 'risoWorkDir not set', { status: 409 });
    const risoDir = path.join(risoWorkDir, 'reels', '_riso');
    if (!fs.existsSync(risoDir)) throw new AppError('riso_not_configured', '_riso folder not found', { status: 409 });
    // M4c: packs live under paths.data, not risoScratchDir
    const pack = await importPack(risoDir, paths.data);
    ok(res, { sha12: pack.sha12, createdAt: pack.createdAt ?? null });
  });

  // ---- POST /api/riso/engine/activate ----
  // { sha } activate a pack by sha12. Laptop only.
  router.post('/api/riso/engine/activate', async (req, res) => {
    requireEnabled();
    laptopOnly(req);
    const body = await readJson(req);
    const sha = body?.sha;
    if (!sha || typeof sha !== 'string') throw invalid('sha is required');
    if (!HEX12_RE.test(sha)) throw invalid('sha must be a 12-character hex string');
    await activatePack(paths.data, sha);
    ok(res, { activated: sha });
  });

  // Takes a reel still needs: its voice, and, while it has no finished one, the earlier voice that comes back if the new run fails.
  const VOICE_STEPS_IN_USE = `SELECT result_json FROM riso_steps AS s WHERE kind = 'voice' AND (status NOT IN ('failed','cancelled','superseded')
    OR (status = 'superseded' AND NOT EXISTS (SELECT 1 FROM riso_steps AS n WHERE n.episode_id = s.episode_id AND n.kind = 'voice' AND n.status IN ('done','accepted'))))`;

  // ---- GET /api/riso/takes/space ----
  // List app-downloaded voice run folders in <risoWorkDir>/voice-data/ that have .app-run.json
  // AND have a matching riso_voice_runs row. Reports size, episode title, and in-use status.
  router.get('/api/riso/takes/space', async (req, res) => {
    requireEnabled();
    const risoWork = workDir();
    if (!risoWork) { ok(res, { runs: [] }); return; }
    const voiceDataDir = path.join(risoWork, 'voice-data');
    if (!fs.existsSync(voiceDataDir)) { ok(res, { runs: [] }); return; }

    let entries;
    try { entries = fs.readdirSync(voiceDataDir, { withFileTypes: true }); }
    catch { ok(res, { runs: [] }); return; }

    // For in-use check: find all live (not failed/cancelled/superseded) voice steps and their runDir
    const liveVoiceSteps = db.all(VOICE_STEPS_IN_USE);
    const inUseRunIds = new Set();
    for (const step of liveVoiceSteps) {
      try {
        const r = JSON.parse(step.result_json ?? '{}');
        if (r.runId) inUseRunIds.add(r.runId);
        if (r.runDir) inUseRunIds.add(r.runDir);
      } catch {}
    }

    const episodeRows = db.all('SELECT * FROM riso_episodes');
    const episodeById = new Map(episodeRows.map((e) => [e.id, e]));

    const runs = [];
    for (const ent of entries) {
      if (!ent.isDirectory()) continue;
      const runDir = path.join(voiceDataDir, ent.name);

      // Security: lstat to refuse symlinks
      let lstat;
      try { lstat = fs.lstatSync(runDir); } catch { continue; }
      if (lstat.isSymbolicLink()) continue;

      // Must have .app-run.json marker
      const markerPath = path.join(runDir, '.app-run.json');
      if (!fs.existsSync(markerPath)) continue;

      // Must have a riso_voice_runs DB row
      const run = db.get('SELECT * FROM riso_voice_runs WHERE id = ? COLLATE NOCASE', ent.name);
      if (!run) continue;

      // Compute size (wav files only)
      let sizeMB = 0;
      try {
        for (const f of fs.readdirSync(runDir)) {
          if (f.endsWith('.wav')) {
            try { sizeMB += fs.statSync(path.join(runDir, f)).size; } catch {}
          }
        }
        sizeMB = Math.round(sizeMB / (1024 * 1024) * 100) / 100;
      } catch {}

      const episode = episodeById.get(run.episode_id);
      const inUse = inUseRunIds.has(run.id) || !VOICE_RUN_FINISHED.has(run.status);

      runs.push(Object.freeze({
        runId: run.id,
        episodeTitle: episode?.title ?? null,
        episodeId: run.episode_id,
        sizeMB,
        inUse,
      }));
    }

    ok(res, { runs });
  });

  // ---- POST /api/riso/takes/free ----
  // Delete the .wav files for specified completed voice run folders. Laptop only; flag-gated.
  // Body: { runIds: string[] } — each matching /^rvr_[a-z0-9]+$/, max 50.
  // Refuses any run that is in use by a live voice or pick step.
  // Never deletes the .app-run.json marker or non-wav files.
  const VOICE_RUN_FINISHED = new Set(['done', 'failed', 'cancelled']);
  const FreeBodySchema = z.object({
    runIds: z.array(z.string().regex(/^rvr_[a-z0-9]+$/)).max(50),
  }).strict();

  router.post('/api/riso/takes/free', async (req, res) => {
    requireEnabled();
    laptopOnly(req);

    const raw = await readJson(req);
    const parsed = FreeBodySchema.safeParse(raw ?? {});
    if (!parsed.success) throw invalid('Invalid body: ' + parsed.error.issues.map((i) => i.message).join(', '));
    const { runIds } = parsed.data;

    const risoWork = workDir();
    if (!risoWork) throw new AppError('riso_not_configured', 'risoWorkDir not set in local-tools.json', { status: 409 });
    const voiceDataDir = path.join(risoWork, 'voice-data');

    // Find in-use run IDs
    const liveVoiceSteps = db.all(VOICE_STEPS_IN_USE);
    const inUseRunIds = new Set();
    for (const step of liveVoiceSteps) {
      try {
        const r = JSON.parse(step.result_json ?? '{}');
        if (r.runId) inUseRunIds.add(r.runId);
        if (r.runDir) inUseRunIds.add(r.runDir);
      } catch {}
    }

    const freed = [];
    const refused = [];

    // Check every run before deleting anything: a refusal must never leave some runs already freed.
    const rows = runIds.map((runId) => ({ runId, run: db.get('SELECT * FROM riso_voice_runs WHERE id = ?', runId) }));
    for (const { runId, run } of rows) {
      // A run that has not finished (still on Kaggle or downloading) has no step result yet but is busy.
      if (run && (inUseRunIds.has(runId) || !VOICE_RUN_FINISHED.has(run.status))) {
        throw new AppError('riso_run_in_use', `Voice run ${runId} is still in use and cannot be freed.`, { status: 409 });
      }
    }

    for (const { runId, run } of rows) {
      // Must have a DB row
      if (!run) {
        refused.push({ runId, reason: 'not found in DB' });
        continue;
      }

      const runDir = path.join(voiceDataDir, runId);
      if (!fs.existsSync(runDir)) { freed.push({ runId, deletedWavs: 0 }); continue; }

      // Security: lstat to refuse symlinks
      let lstat;
      try { lstat = fs.lstatSync(runDir); } catch { refused.push({ runId, reason: 'stat failed' }); continue; }
      if (lstat.isSymbolicLink()) { refused.push({ runId, reason: 'symlink refused' }); continue; }

      // Delete only .wav files (keep .app-run.json and other metadata)
      let deletedWavs = 0;
      try {
        for (const f of fs.readdirSync(runDir)) {
          if (!f.endsWith('.wav')) continue;
          const wavPath = path.join(runDir, f);
          try { fs.rmSync(wavPath, { force: true }); deletedWavs++; } catch {}
        }
      } catch {}

      freed.push({ runId, deletedWavs });
    }

    if (refused.length > 0 && freed.length === 0) {
      throw new AppError('riso_runs_not_found', `No runs freed. Refused: ${refused.map((r) => r.runId).join(', ')}`, { status: 404 });
    }

    ok(res, { freed, refused });
  });
}
