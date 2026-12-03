// Phase 1–3B: Riso Series API.
// All /api/riso/* routes answer 409 when settings.risoReels.enabled is false.
// Write routes (POST) are laptop-only: they check req.viaPhone and refuse with 403.
//
//   GET  /api/riso/status                     setup check: enabled, workDirSet, reelsRootReady
//   GET  /api/riso/episodes                   registered episodes + addable folders
//   POST /api/riso/episodes                   {reel} register an episode by folder name
//   GET  /api/riso/episodes/:id               one episode: steps, ready check, next action
//   POST /api/riso/episodes/:id/file          enqueue riso.file job (dry or save)
//
//   POST /api/riso/episodes/:id/render        enqueue riso.render job { voiceDir }
//   GET  /api/riso/steps/:id/video            stream the render mp4 for a done render step
//   POST /api/riso/steps/:id/cancel           cancel a running render step (kills its job)
//
//   GET  /api/riso/engine                     active pack: sha, createdAt
//   POST /api/riso/engine/update              import HEAD engine files into a new pack
//   POST /api/riso/engine/activate            { sha } activate a pack
//
// Phone-block: POST /api/riso is in PHONE_BLOCKED (src/web/phone.js).
import fs from 'node:fs';
import path from 'node:path';
import { AppError, conflict, invalid, notFound } from '../core/errors.js';
import { paths } from '../config.js';
import { nowIso } from '../core/util.js';
import { localTools } from '../core/local-tools.js';
import { risoScratchBase, fromScratchRel } from '../riso/render/scratch-paths.js';
import { ok, readJson } from './http.js';
import { reelsProjectsRoot } from './reels-paths.js';
import { discoverEpisodes } from '../riso/episode/discover.js';
import { checkReadiness } from '../riso/episode/readiness.js';
import { safeParseEpisodeManifest } from '../riso/episode/manifest-schema.js';
import { insertEpisode, getEpisodeById, getEpisodeByReelRel, listEpisodes, listStepsForEpisode, getStepById } from '../riso/steps-store.js';
import { getActivePack, activatePack, importPack } from '../riso/engine/pack.js';
import { enqueue, cancelJob } from '../jobs/queue.js';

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

/** opts are for tests: _reelsRoot overrides the default reels root. */
export function registerRiso(router, ctx, opts = {}) {
  const { db, getSettings, worker } = ctx;
  const root = () => opts._reelsRoot ?? reelsProjectsRoot();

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

  // ---- GET /api/riso/status ----
  router.get('/api/riso/status', async (req, res) => {
    requireEnabled();
    const tools = localTools();
    const workDir = tools.risoWorkDir;
    const workDirSet = Boolean(workDir && (() => { try { return fs.statSync(workDir).isDirectory(); } catch { return false; } })());
    const reelRoot = root();
    const reelsRootReady = Boolean(reelRoot && (() => { try { return fs.statSync(reelRoot).isDirectory(); } catch { return false; } })());
    ok(res, { enabled: true, workDirSet, reelsRootReady });
  });

  // ---- GET /api/riso/episodes ----
  router.get('/api/riso/episodes', async (req, res) => {
    requireEnabled();
    const episodes = listEpisodes(db);
    const registeredRels = new Set(episodes.map((e) => e.reel_rel));
    // Derive stage for each registered episode
    const episodesWithStage = episodes.map((ep) => {
      const { stage, stageLabel } = deriveEpisodeStage(ep);
      return Object.freeze({ ...ep, stage, stageLabel });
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

    const steps = listStepsForEpisode(db, episode.id);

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

    ok(res, { episode, steps, readiness });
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

    const job = enqueue(db, {
      type: 'riso.file',
      payload: { episodeId: params.id, mode },
      maxAttempts: 1,
    });

    ok(res, { jobId: job.id, episodeId: params.id, mode });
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
    if (activeRender) throw conflict('A render is already in progress for this episode', 'Wait for it to finish or cancel it first.');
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
    let mp4;
    try { mp4 = path.join(fromScratchRel(risoScratchBase(localTools()), result.outRel), 'final.mp4'); } catch {
      throw new AppError('riso_not_ready', 'Video file not found', { status: 404 });
    }
    if (!fs.existsSync(mp4)) throw new AppError('riso_not_ready', 'Video file not found', { status: 404 });
    const stat = fs.statSync(mp4);
    res.writeHead(200, {
      'Content-Type': 'video/mp4',
      'Content-Length': String(stat.size),
      'Content-Disposition': `inline; filename="riso-${params.id}.mp4"`,
    });
    // L5: handle stream errors after headers are sent
    const stream = fs.createReadStream(mp4);
    stream.on('error', () => { try { res.end(); } catch {} });
    stream.pipe(res);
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
    if (step.job_id) {
      // H2a: signal the worker to abort the running job before marking it cancelled
      worker?.requestCancel?.(step.job_id);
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
}
