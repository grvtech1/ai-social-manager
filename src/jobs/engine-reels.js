// R3-PORT: the engine.reels job - renders a 3D reel with the vendored engine (plan sections 2, 3 and 4).
//
// mode "preview": a small, fast render for polish. The file is KEPT in the reel's cache folder and returned by name; nothing
//                 is filed. mode "full": the same render at full size, then the EXISTING filing path (reelsRenderJob: loudness,
//                 cover, probe, file as "rendered", QC queued). Nothing is ever published or scheduled here.
//
// Steps (each can fail with a plain-English AppError; the temporary copy is removed on every path):
//   1. payload (zod) and settings: the job is OFF unless Settings > Reel engine is on;
//   2. the reel folder must be strictly inside the reels folder (real paths, links resolved);
//   3. the spec is loaded through the sanitising schema (src/reels/engine-spec.js): an escaping path is refused here;
//   4. memory guard; 5. a snapshot of the spec's closure in a NEW folder under <scratch>/_snap (the engine never sees the reel
//      folder or the original spec); 6. the reel cache folder is marked as used; 7. a dry run of the engine to learn how many
//      windows must be made; 8. the disk guard (other reels' caches may be removed to make room, never this reel's);
//   9. the render; 10. preview: keep the file / full: hand the snapshot and the engine's own mix to reelsRenderJob.
//
// The reel id passed to the engine is stable (folder name + 6 hex of sha1(real project path + spec name)), so the window cache
// hits again although every run renders from a snapshot in a different place.
//
// Retry: engine_busy / engine_low_disk / engine_file_locked (from the runner) and engine_low_memory (here) are retryable with
// details.retryAfterSec >= 120 (the queue waits at least that long: no tight loop). The route that enqueues the job should
// allow 6 attempts. Everything else stops the job.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { AppError, invalid } from '../core/errors.js';
import { jobSignal } from '../core/job-context.js';
import { freeCommitMb } from '../media/memory.js';
import { resolveEngineConfig } from '../reels/engine-config.js';
import { DISK, ensureDiskBudget, isReelId, markReelUsed, pruneOtherReels } from '../reels/engine-disk.js';
import { runEngine, verifyVideoOutput } from '../reels/engine-runner.js';
import { snapshotSpecClosure } from '../reels/engine-snapshot.js';
import { MOUTH_SCHEDULE_TARGET, loadEngineSpec, specPathProblem } from '../reels/engine-spec.js';
import { reelsProjectsRoot, validateReelsPaths } from '../web/reels-paths.js';
import { reelsRenderJob } from './reels-render.js';

export const SNAPSHOT_FOLDER = '_snap';
// The worker stops any engine.reels job after 90 minutes (worker.js): these leave room for the steps around the render.
export const ENGINE_TIMEOUTS = Object.freeze({ dryRun: 60_000, preview: 30 * 60_000, full: 70 * 60_000 });
const RETRY_LATER_SEC = 300;
export const PREVIEW_PARTS = Object.freeze(['make', 'preview.mp4']); // R3-PORT-4: the preview route serves exactly this file

// ---- the payload ----

const text = (max) => z.string().min(1).max(max);
const flag = z.boolean().optional();
const PAYLOAD = z.object({
  projectDir: text(500),
  specFile: text(500),
  mode: z.enum(['preview', 'full']),
  importFile: text(500).optional(),
  contentId: text(80).nullish(),
  disclosureProfile: z.object({ syntheticPresenter: flag, aiTwin: flag, syntheticVoice: flag, animated: flag }).strict().nullish(),
}).strict();

function parsePayload(payload) {
  const parsed = PAYLOAD.safeParse(payload);
  if (parsed.success) return parsed.data;
  const where = parsed.error.issues.slice(0, 3).map((i) => (i.path.length ? i.path.join('.') : (i.keys ?? ['(payload)']).join(', ')).slice(0, 40));
  throw invalid(`The reel job settings are not valid (${where.join('; ')})`);
}

// ---- the reel folder and the reel id ----

/** The real path of the reel folder, which must be strictly inside the reels folder (links are resolved first). */
function checkProject(projectDir, root) {
  if (!root) throw invalid('Reel render is not enabled on this instance');
  if (!path.isAbsolute(projectDir) || /^[\\/]{2}/.test(projectDir)) throw invalid('The reel folder must be a full path on a drive');
  let real;
  let realRoot;
  try {
    real = fs.realpathSync.native(projectDir);
    realRoot = fs.realpathSync.native(root);
  } catch {
    throw invalid('The reel folder is not there');
  }
  const rel = path.relative(realRoot, real);
  if (rel === '' || rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) throw invalid('The reel folder must be inside the reels folder');
  return real;
}

/** The engine reel id: folder name (letters, digits, "_" and "-" only) + 6 hex of sha1(real project path + spec name). */
export function stableReelId(realProject, specName) {
  const abs = path.resolve(realProject);
  const fold = process.platform === 'win32' ? (s) => s.toLowerCase() : (s) => s;
  const folder = path.basename(abs).replace(/[^A-Za-z0-9_-]/g, '_').replace(/^[_-]+/, '').slice(0, 56) || 'reel';
  const id = `${folder}-${crypto.createHash('sha1').update(`${fold(abs)}\n${fold(specName)}`).digest('hex').slice(0, 6)}`;
  if (!isReelId(id)) throw invalid('Could not make a safe name for the reel cache');
  return id;
}

/** Full mode: the sound file must be a .wav named by the spec; both it and the import file go through the existing reels path check. */
function fullPaths(p, loaded, project, reelsRoot) {
  if (!p.importFile) throw invalid('A full render needs the import file (the app-import.json next to the spec)');
  const mix = loaded.files.find((f) => f.field === 'audio.mix');
  if (!mix || !/\.wav$/i.test(mix.to)) throw invalid('A full render needs "audio.mix" in the spec: the finished sound, as a .wav file');
  const validated = validateReelsPaths(project, path.join(project, ...mix.to.split('/')), p.importFile, reelsRoot);
  const importRel = path.relative(validated.projectDir, validated.specFile).split(path.sep).join('/');
  const why = specPathProblem(importRel);
  if (why) throw invalid(`The import file name ${why}`);
  return { validated, importRel };
}

/** Everything that can be checked without touching the disk. Throws before any folder is made. Exported (R3-PORT-4) so the route checks a request with the job's own rules before it queues one. */
export function prepare({ payload, settings, reelsRoot, _tools, _env }) {
  const p = parsePayload(payload);
  const config = resolveEngineConfig({ settings: settings?.engineReels, tools: _tools, env: _env });
  if (!config.enabled) throw new AppError('engine_disabled', 'Turn on Reel engine in Settings first.', { status: 409, retryable: false, hint: 'Settings, Reel engine.' });
  const project = checkProject(p.projectDir, reelsRoot);
  const loaded = loadEngineSpec({ projectDir: project, specFile: p.specFile });
  const full = p.mode === 'full' ? fullPaths(p, loaded, project, reelsRoot) : null;
  return Object.freeze({ p, mode: p.mode, config, project, loaded, full, reelId: stableReelId(project, loaded.specName) });
}

async function checkMemory(config, freeMemory) {
  const free = await freeMemory();
  if (Number.isFinite(free) && free >= config.minFreeMemoryMB) return;
  const have = Number.isFinite(free) ? ` (${Math.round(free)} MB free, needs ${config.minFreeMemoryMB} MB)` : '';
  throw new AppError('engine_low_memory', `Not enough free memory to render${have}. Close other programs. The app will try again in about 5 minutes.`, {
    status: 503, retryable: true, hint: 'Close other programs to free memory.', details: { retryAfterSec: RETRY_LATER_SEC },
  });
}

// ---- steps with the engine ----

const bad = (message) => new AppError('engine_bad_result', message, { status: 502, retryable: false, hint: 'Run the render again.' });
const summary = (r) => ({ windows: { ...r.windows }, minutes: Math.round(((r.secs ?? 0) / 60) * 10) / 10, gpu: r.gpu?.used ?? null });

/** A dry run: how many windows the reel has and how many are already in the cache. */
async function measure(job, snap, { run, signal }) {
  const { result } = await run({ tool: 'render', specFile: snap.specFile, reelId: job.reelId, options: { dryRun: true, preview: job.mode === 'preview' }, config: job.config, timeoutMs: ENGINE_TIMEOUTS.dryRun, signal, log: () => {} });
  const w = result.windows;
  if (!w) throw bad('The reel engine did not say how many windows the reel has.');
  // Without a mouth schedule file the engine builds one first, and then every window key changes: plan for all windows.
  const scheduleThere = snap.files.some((f) => f.rel === MOUTH_SCHEDULE_TARGET);
  return Object.freeze({ total: w.total, toRender: scheduleThere ? Math.max(0, w.total - w.cached) : w.total });
}

function makeRoom(job, plan, { _freeMB, _dirs }, log) {
  const perWindowMB = DISK.windowMB[job.mode === 'full' ? 'full' : 'preview'];
  const { pruned } = ensureDiskBudget({
    keepReelId: job.reelId, scratchDir: job.config.scratchDir, ..._dirs, freeMB: _freeMB, minFreeDiskMB: job.config.minFreeDiskMB,
    windowsToRender: plan.toRender, perWindowMB, videoMB: Math.ceil(plan.total * perWindowMB), keepFinal: job.mode === 'full',
  });
  if (pruned.length) log(`Freed disk space by removing the cache of ${pruned.length} other ${pruned.length === 1 ? 'reel' : 'reels'}`, null, 'info');
}

async function renderReel(job, snap, outFile, { run, log, signal }) {
  const options = { out: outFile, preview: job.mode === 'preview', prune: true, gate: job.mode === 'full' ? 'on' : 'warn', lockWaitMin: job.config.lockWaitMinutes };
  const { result } = await run({ tool: 'render', specFile: snap.specFile, reelId: job.reelId, options, config: job.config, timeoutMs: ENGINE_TIMEOUTS[job.mode], signal, log });
  verifyVideoOutput(result, outFile);
  return result;
}

async function renderPreview(job, snap, ctx) {
  const out = path.join(job.config.scratchDir, job.reelId, ...PREVIEW_PARTS);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.rmSync(out, { force: true }); // a failed render must never show the old preview
  const result = await renderReel(job, snap, out, ctx);
  return Object.freeze({ mode: 'preview', reelId: job.reelId, previewFile: PREVIEW_PARTS.join('/'), ...summary(result) });
}

async function renderFull(job, snap, ctx) {
  const outFile = path.join(snap.dir, 'out', 'render.mp4');
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  let rendered = null;
  const { validated } = job.full;
  const filed = await ctx.importer({
    db: ctx.db, settings: ctx.settings, projectDir: job.project, voiceFile: validated.voiceFile, specFile: validated.specFile,
    contentId: job.p.contentId ?? undefined, disclosureProfile: job.p.disclosureProfile ?? null,
    premixedAudio: true, jobId: null, log: ctx.log, signal: ctx.signal,
    _validatePaths: () => validated, _snapshotProject: () => snap.dir,
    renderer: async () => {
      rendered = await renderReel(job, snap, outFile, ctx);
      return { outFile };
    },
  });
  if (!rendered) throw bad('The reel engine was not run.');
  return Object.freeze({ mode: 'full', ...filed, reelId: job.reelId, ...summary(rendered) });
}

// ---- housekeeping ----

const quietly = (log, what, fn) => {
  try {
    return fn();
  } catch (err) {
    log(`${what} (${String(err?.code ?? 'error').slice(0, 20)})`, null, 'warn');
    return null;
  }
};

const removeSnapshot = (dest, log) => quietly(log, 'Could not remove the temporary copy of the reel', () => fs.rmSync(dest, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));

/** After a good run: keep the caches of all reels together under the size limit (this reel's is never removed). */
function tidyCaches(job, log) {
  const r = quietly(log, 'Could not clean old reel caches', () => pruneOtherReels({ scratchDir: job.config.scratchDir, keepReelId: job.reelId, cacheMaxMB: job.config.cacheMaxMB }));
  if (r?.removed.length) log(`Removed the cache of ${r.removed.length} old ${r.removed.length === 1 ? 'reel' : 'reels'} to keep the cache under ${job.config.cacheMaxMB} MB`, null, 'info');
}

/**
 * Run one engine.reels job. opts: { db, settings, payload, log, signal, reelsRoot }. The `_` options are for tests:
 * _run (the runner), _import (the importer), _freeCommitMb, _freeMB, _dirs ({ mediaDir, systemDir }), _tools, _env.
 */
export async function engineReelsJob(opts) {
  const { db, settings, log = () => {}, signal = jobSignal(), reelsRoot = reelsProjectsRoot() } = opts;
  const ctx = { db, settings, log, signal, run: opts._run ?? runEngine, importer: opts._import ?? reelsRenderJob };
  signal?.throwIfAborted();
  const job = prepare({ ...opts, reelsRoot });
  await checkMemory(job.config, opts._freeCommitMb ?? freeCommitMb);
  signal?.throwIfAborted();
  const dest = path.join(job.config.scratchDir, SNAPSHOT_FOLDER, `${job.reelId}-${Date.now().toString(36)}-${crypto.randomBytes(4).toString('hex')}`);
  try {
    const toCopy = job.full ? { ...job.loaded, files: [...job.loaded.files, { field: 'importFile', kind: 'ref', from: job.full.importRel, to: job.full.importRel }] } : job.loaded;
    const snap = snapshotSpecClosure({ projectDir: job.project, loaded: toCopy, destDir: dest });
    log(`Copied ${snap.files.length} files of the reel for the render`, null, 'info');
    quietly(log, 'Could not mark the reel cache as used', () => markReelUsed(job.config.scratchDir, job.reelId));
    signal?.throwIfAborted();
    const plan = await measure(job, snap, ctx);
    signal?.throwIfAborted();
    makeRoom(job, plan, opts, log);
    signal?.throwIfAborted();
    const out = job.mode === 'preview' ? await renderPreview(job, snap, ctx) : await renderFull(job, snap, ctx);
    tidyCaches(job, log);
    return out;
  } finally {
    removeSnapshot(dest, log);
  }
}
