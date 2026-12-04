// Phase 7: riso.cleanup — daily housekeeping for scratch folders, unfiled renders, and old stills.
//
// Two pure exports:
//   planCleanup({ db, scratchBase, workDir, now, keepRenders?, scratchMaxAgeDays?, _reelsRoot? })
//     → frozen list of { path, reason, bytes, base }  (touches nothing)
//   runCleanup(plan, { log })
//     → { freedMB, count, errors }  (deletes; re-checks each path before deletion)
//
// Also exports:
//   diskBand(freeMB)  → 'ok' | 'low' | 'critical'  (thresholds: < 10 GB → low, < 3 GB → critical)
import fs from 'node:fs';
import path from 'node:path';

const MB = 1024 * 1024;
const GB = 1024; // in MB units

/** Returns true when child is strictly inside parent (after lowercasing on Windows). */
function strictlyInside(parent, child) {
  const fold = process.platform === 'win32' ? (s) => s.toLowerCase() : (s) => s;
  const rel = path.relative(fold(path.resolve(parent)), fold(path.resolve(child)));
  return rel !== '' && rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
}

/** Estimate total bytes in a directory tree (best-effort; returns 0 on any error). */
function estimateDirBytes(dirPath) {
  let total = 0;
  try {
    const entries = fs.readdirSync(dirPath, { withFileTypes: true });
    for (const ent of entries) {
      const full = path.join(dirPath, ent.name);
      if (ent.isFile()) {
        try { total += fs.statSync(full).size; } catch {}
      } else if (ent.isDirectory()) {
        total += estimateDirBytes(full);
      }
    }
  } catch {}
  return total;
}

/**
 * Extract the scratch-relative outRel from a render step row.
 * The render step stores result_json.outRel = 'jobs/<jobId>/out'.
 * Returns null if not parseable.
 */
function getOutRelFromStep(step) {
  if (!step.result_json) return null;
  try {
    const r = JSON.parse(step.result_json);
    return typeof r.outRel === 'string' ? r.outRel : null;
  } catch {
    return null;
  }
}

/**
 * Resolve 'jobs/<jobId>/out' → '<scratchBase>/jobs/<jobId>' (the parent of outDir).
 * Returns null if the path would be outside scratchBase or has path traversal.
 */
function jobDirFromOutRel(scratchBase, outRel) {
  if (typeof outRel !== 'string' || !outRel) return null;
  // outRel should look like 'jobs/<jobId>/out'
  const parts = outRel.split('/');
  // Remove the trailing 'out' to get the job dir
  const jobParts = parts.slice(0, -1); // 'jobs/<jobId>'
  if (!jobParts.every((p) => p && !p.includes('..') && !p.includes('\\'))) return null;
  const jobDir = path.resolve(scratchBase, ...jobParts);
  if (!strictlyInside(scratchBase, jobDir)) return null;
  return jobDir;
}

/** Disk band classification. freeMB is the free space in MB. */
export function diskBand(freeMB) {
  if (freeMB < 3 * GB) return 'critical';
  if (freeMB < 10 * GB) return 'low';
  return 'ok';
}

/**
 * Plan cleanup without touching anything.
 *
 * @param {object} opts
 * @param {object} opts.db
 * @param {string} opts.scratchBase   - riso scratch root (from local-tools risoScratchDir)
 * @param {string} opts.workDir       - riso work dir (from local-tools risoWorkDir)
 * @param {Date}   opts.now           - current time (injectable for tests)
 * @param {number} [opts.keepRenders=3]        - how many done renders per episode to keep
 * @param {number} [opts.scratchMaxAgeDays=2]  - age threshold for scratch sweep
 * @param {string} [opts._reelsRoot]           - override reels root (for tests)
 * @returns {ReadonlyArray<{path:string, reason:string, bytes:number, base:string}>}
 */
export async function planCleanup({ db, scratchBase, workDir, now, keepRenders = 3, scratchMaxAgeDays = 2, _reelsRoot = null } = {}) {
  const plan = [];
  if (!scratchBase) return Object.freeze(plan);
  const realScratch = path.resolve(scratchBase);
  const cutoffMs = scratchMaxAgeDays * 24 * 3600 * 1000;

  // ── Load DB data ────────────────────────────────────────────────────────────
  const episodes = db.all('SELECT * FROM riso_episodes').map(Object.freeze);
  const episodeById = new Map(episodes.map((e) => [e.id, e]));
  const filedEpisodeIds = new Set(episodes.filter((e) => e.content_id).map((e) => e.id));

  const allRenderSteps = db.all(
    "SELECT * FROM riso_steps WHERE kind = 'render' ORDER BY created_at DESC",
  ).map(Object.freeze);

  // ── Build protected set for scratch folders ─────────────────────────────────
  const activeJobDirs = new Set();   // queued/running: never touch
  const protectedJobDirs = new Set(); // newest done or filed: skip

  for (const step of allRenderSteps) {
    const outRel = getOutRelFromStep(step);
    const jobDir = outRel ? jobDirFromOutRel(realScratch, outRel) : null;
    if (!jobDir) continue;
    const key = jobDir.toLowerCase();

    if (step.status === 'queued' || step.status === 'running') {
      activeJobDirs.add(key);
    }
  }

  // Per episode: keep newest keepRenders done renders + all renders for filed episodes
  const episodeRenderSteps = new Map(); // episodeId → sorted done render steps
  for (const ep of episodes) {
    const done = allRenderSteps.filter((s) => s.episode_id === ep.id && s.status === 'done');
    // sorted newest first (already DESC from DB query)
    episodeRenderSteps.set(ep.id, done);
  }

  for (const ep of episodes) {
    const done = episodeRenderSteps.get(ep.id) ?? [];
    const isFiledEp = filedEpisodeIds.has(ep.id);
    // For filed episodes: protect ALL done render steps; otherwise only keepRenders newest
    const toProtect = isFiledEp ? done : done.slice(0, keepRenders);
    for (const step of toProtect) {
      const outRel = getOutRelFromStep(step);
      const jobDir = outRel ? jobDirFromOutRel(realScratch, outRel) : null;
      if (jobDir) protectedJobDirs.add(jobDir.toLowerCase());
    }
  }

  // ── Scratch sweep: scan jobs/* on disk ──────────────────────────────────────
  const jobsDir = path.join(realScratch, 'jobs');
  if (fs.existsSync(jobsDir)) {
    let entries;
    try { entries = fs.readdirSync(jobsDir); } catch { entries = []; }

    for (const name of entries) {
      const full = path.join(jobsDir, name);
      let lstat;
      try { lstat = fs.lstatSync(full); } catch { continue; }

      // Refuse symlinks/junctions
      if (lstat.isSymbolicLink()) continue;
      if (!lstat.isDirectory()) continue;

      // Security: must be strictly inside scratchBase (after resolve)
      const resolved = path.resolve(full);
      if (!strictlyInside(realScratch, resolved)) continue;

      const normalizedDir = resolved.toLowerCase();

      // Never touch active steps
      if (activeJobDirs.has(normalizedDir)) continue;

      // Never touch protected (newest/filed) steps
      if (protectedJobDirs.has(normalizedDir)) continue;

      // Age check
      if (now.getTime() - lstat.mtime.getTime() < cutoffMs) continue;

      plan.push(Object.freeze({
        path: resolved,
        reason: 'old scratch job folder',
        bytes: estimateDirBytes(resolved),
        base: realScratch,
      }));
    }
  }

  // ── Stills sweep ────────────────────────────────────────────────────────────
  const reelsRoot = _reelsRoot;
  if (reelsRoot && fs.existsSync(reelsRoot)) {
    const allStillsSteps = db.all(
      "SELECT * FROM riso_steps WHERE kind = 'stills' ORDER BY created_at DESC",
    ).map(Object.freeze);

    // Live stills: not failed/cancelled/superseded — never delete
    const liveStillsIds = new Set(
      allStillsSteps
        .filter((s) => !['failed', 'cancelled', 'superseded'].includes(s.status))
        .map((s) => s.id),
    );

    for (const step of allStillsSteps) {
      if (liveStillsIds.has(step.id)) continue;

      const episode = episodeById.get(step.episode_id);
      if (!episode) continue;

      // Build the stills folder path: <reelsRoot>/<reelRel>/app/stills/<stepId>
      const stillsDir = path.join(reelsRoot, episode.reel_rel, 'app', 'stills', step.id);
      if (!fs.existsSync(stillsDir)) continue;

      let lstat;
      try { lstat = fs.lstatSync(stillsDir); } catch { continue; }
      if (lstat.isSymbolicLink()) continue;
      if (!lstat.isDirectory()) continue;

      // Age check
      if (now.getTime() - lstat.mtime.getTime() < cutoffMs) continue;

      // Security: must be inside reelsRoot
      let resolved;
      try { resolved = fs.realpathSync.native(stillsDir); } catch { continue; }
      if (!strictlyInside(reelsRoot, resolved)) continue;

      plan.push(Object.freeze({
        path: resolved,
        reason: 'old stills folder',
        bytes: estimateDirBytes(resolved),
        base: path.resolve(reelsRoot),
      }));
    }
  }

  return Object.freeze(plan);
}

/**
 * Execute a plan from planCleanup.
 * Re-checks each path is inside its base and not a symlink before deleting.
 *
 * @param {ReadonlyArray<{path:string, reason:string, bytes:number, base?:string}>} plan
 * @param {{ log: (msg: string) => void }} ctx
 * @returns {{ freedMB: number, count: number, errors: Array<{path:string, error:string}> }}
 */
export async function runCleanup(plan, { log }) {
  let freedBytes = 0;
  let count = 0;
  const errors = [];

  for (const item of plan) {
    const { path: p, bytes = 0, base } = item;

    // Re-check: must not be a symlink right before deletion
    let lstat;
    try {
      lstat = fs.lstatSync(p);
    } catch {
      // Path gone already — count as 0 bytes, not an error
      continue;
    }
    if (lstat.isSymbolicLink()) {
      errors.push({ path: p, error: 'symlink refused (re-check before delete)' });
      continue;
    }

    // Re-check: must still be inside its base
    if (base && !strictlyInside(base, p)) {
      errors.push({ path: p, error: 'path outside base (re-check before delete)' });
      continue;
    }

    try {
      fs.rmSync(p, { recursive: true, force: true });
      freedBytes += bytes;
      count++;
    } catch (err) {
      errors.push({ path: p, error: err.message ?? String(err) });
    }
  }

  const freedMB = Number((freedBytes / MB).toFixed(2));
  log(`[riso.cleanup] freed ${freedMB} MB across ${count} item(s)${errors.length ? `, ${errors.length} error(s)` : ''}`);

  return Object.freeze({ freedMB, count, errors: Object.freeze(errors) });
}
