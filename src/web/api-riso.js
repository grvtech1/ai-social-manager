// Phase 1: read-only Series API for the AI-andar-se reel episodes.
// All /api/riso/* routes answer 409 when settings.risoReels.enabled is false.
// Write routes (POST) are laptop-only: they check req.viaPhone and refuse with 403.
//
//   GET  /api/riso/status             setup check: enabled flag, risoWorkDir presence
//   GET  /api/riso/episodes           registered episodes + addable folders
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
import { insertEpisode, getEpisodeById, getEpisodeByReelRel, listEpisodes, listStepsForEpisode } from '../riso/steps-store.js';

const DISABLED_MSG = 'Turn on Riso reels in Settings first.';

/** opts are for tests: _reelsRoot overrides the default reels root. */
export function registerRiso(router, ctx, opts = {}) {
  const { db, getSettings } = ctx;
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

  // ---- GET /api/riso/status ----
  router.get('/api/riso/status', async (req, res) => {
    requireEnabled();
    const tools = localTools();
    const workDir = tools.risoWorkDir;
    const workDirExists = workDir ? (() => { try { return fs.statSync(workDir).isDirectory(); } catch { return false; } })() : false;
    ok(res, {
      enabled: true,
      risoWorkDir: workDir || null,
      risoWorkDirExists: workDirExists,
      reelsRoot: root() || null,
    });
  });

  // ---- GET /api/riso/episodes ----
  router.get('/api/riso/episodes', async (req, res) => {
    requireEnabled();
    const episodes = listEpisodes(db);
    const registeredRels = new Set(episodes.map((e) => e.reel_rel));
    // Also find addable folders (have episode.json, not yet registered)
    const discovered = await discoverEpisodes(root());
    const addable = discovered.filter((d) => !registeredRels.has(d.reel_rel)).map((d) => ({
      reel_rel: d.reel_rel,
      manifest: d.manifest,
    }));
    ok(res, { episodes, addable });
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

    // Check episode.json
    const episodeFile = path.join(realReel, 'episode.json');
    let manifest;
    try { manifest = JSON.parse(fs.readFileSync(episodeFile, 'utf8')); } catch { throw invalid(`episode.json not found in '${reel}'`); }

    // Discover validates the schema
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

    // Run the ready check if the reel folder is accessible
    const reelDir = path.join(root(), episode.reel_rel);
    // Load the manifest from disk for a fresh readiness check
    let readiness = null;
    try {
      const raw = JSON.parse(fs.readFileSync(path.join(reelDir, 'episode.json'), 'utf8'));
      readiness = await checkReadiness(reelDir, raw);
    } catch {
      readiness = null; // reel folder gone or unreadable
    }

    ok(res, { episode, steps, readiness });
  });
}
