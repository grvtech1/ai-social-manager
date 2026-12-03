// Phase 1: read-only Series API for the AI-andar-se reel episodes.
// All /api/riso/* routes answer 409 when settings.risoReels.enabled is false.
// Write routes (POST) are laptop-only: they check req.viaPhone and refuse with 403.
//
//   GET  /api/riso/status             setup check: enabled flag, workDirSet/reelsRootReady booleans
//   GET  /api/riso/episodes           registered episodes (with derived stage) + addable folders
//   POST /api/riso/episodes           {reel} register an episode by folder name
//   GET  /api/riso/episodes/:id       one episode: steps, ready check, next action
//
// Routes for later phases (voice, pick, timeline etc.) are not in Phase 1.
// Phone-block: POST /api/riso is in PHONE_BLOCKED (src/web/phone.js).
import fs from 'node:fs';
import path from 'node:path';
import { AppError, conflict, invalid, notFound } from '../core/errors.js';
import { nowIso } from '../core/util.js';
import { localTools } from '../core/local-tools.js';
import { ok, readJson } from './http.js';
import { reelsProjectsRoot } from './reels-paths.js';
import { discoverEpisodes } from '../riso/episode/discover.js';
import { checkReadiness } from '../riso/episode/readiness.js';
import { safeParseEpisodeManifest } from '../riso/episode/manifest-schema.js';
import { insertEpisode, insertVoiceStep, getEpisodeById, getEpisodeByReelRel, listEpisodes, listStepsForEpisode, getLiveStep } from '../riso/steps-store.js';
import { enqueue } from '../jobs/queue.js';
import { z } from 'zod';
// Phase 6: voice run routes
import { queueRisoVoiceRun, cancelRisoVoiceRun, getRisoVoiceRun, savedKaggleOwners } from '../riso/voice/launch.js';
import { activeVoiceRunCount } from '../riso/voice/slots.js';

const DISABLED_MSG = 'Turn on Riso reels in Settings first.';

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

const VoiceBodySchema = z.object({
  account: z.string().optional(),
  seeds: z.array(z.number().int().min(0)).min(1).max(16).optional(),
}).strict();

/** opts are for tests: _reelsRoot overrides the default reels root. */
export function registerRiso(router, ctx, opts = {}) {
  const { db, getSettings, secrets } = ctx;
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

    const tools = localTools();
    const workDir = tools.risoWorkDir;
    if (!workDir) throw invalid('risoWorkDir is not configured in local-tools.json.');

    const voiceDataDir = path.join(workDir, 'voice-data');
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
    // LOW 8: .app-run.json must be present to confirm the download completed.
    try { fs.accessSync(path.join(realRun, '.app-run.json')); } catch {
      throw invalid('Run folder has no .app-run.json — download did not complete. Run the voice run again.');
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
}
