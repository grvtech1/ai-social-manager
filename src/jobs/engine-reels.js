// R3-PORT: the engine.reels job - renders a 3D reel with the vendored engine (plan sections 2, 3 and 4).
//
// mode "preview": a small, fast render for polish. The file is KEPT in the reel's cache folder and returned by name; nothing
//                 is filed. mode "full": the same render at full size, then the EXISTING filing path (reelsRenderJob: loudness,
//                 cover, probe, file as "rendered", QC queued). Nothing is ever published or scheduled here.
// mode "master" (P06 C1): the full-size picture of one line (no sound, no range), kept as <scratch>/<reel id>/make/master.mp4 and returned by
//                 name; nothing is filed. Saving it to a line is a separate, explicit step (src/looks/shot-promote.js).
//
// Steps (each can fail with a plain-English AppError; the temporary copy is removed on every path):
//   1. payload (zod) and settings: the job is OFF unless Settings > Reel engine is on;
//   2. the reel folder must be strictly inside the reels folder (real paths, links resolved);
//   3. the spec is loaded through the sanitising schema (src/reels/engine-spec.js): an escaping path is refused here;
//   4. memory guard; 5. a snapshot of the spec's closure in a NEW folder under <scratch>/_snap (the engine never sees the reel
//      folder or the original spec); 6. the reel cache folder is marked as used; 7. a dry run of the engine to learn how many
//      windows must be made; 8. the disk guard (other reels' caches may be removed to make room, never this reel's);
//   8b. full only: the premixed audio is measured and, outside -14 +/-0.5 LUFS, mastered into the snapshot (src/reels/engine-audio.js),
//       so a wrong mix ends the job before any window is rendered;
//   9. the render; 10. preview: keep the file / full: hand the snapshot and the engine's own mix (or its mastered copy) to reelsRenderJob.
//
// The reel id passed to the engine is stable (folder name + 6 hex of sha1(real project path + spec name)), so the window cache
// hits again although every run renders from a snapshot in a different place.
//
// Retry (one rule, the same in the runner and here): engine_busy and engine_file_locked (from the runner), engine_snapshot_busy
// (a file that kept changing) and engine_low_memory (here) are retryable with details.retryAfterSec >= 120 (the queue waits at
// least that long: no tight loop). engine_low_disk is NOT retried (plan section 2): it fails again until a person frees space.
// The route that enqueues the job should allow 6 attempts. Everything else stops the job.
//
// Around the steps: a second job for the same reel ends at once (engine_job_exists); snapshot folders an earlier run left behind
// are removed first; the engine's time limit covers its wait for the render lock; and an error that is not one of ours (a raw file
// system error, text from a scene) is wrapped in plain words at the boundary (no path of this PC reaches a job event).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { AppError, invalid } from '../core/errors.js';
import { jobSignal } from '../core/job-context.js';
import { stripAbsPaths } from '../core/strip-paths.js';
import { sha256File } from '../core/util.js';
import { ffmpeg, probe } from '../media/ffmpeg.js';
import { freeCommitMb } from '../media/memory.js';
import { resolveEngineConfig } from '../reels/engine-config.js';
import { kitId } from '../reels/kit-id.js';
import { cleanText } from '../reels/engine-progress.js';
import { DISK, ensureDiskBudget, isReelId, markReelUsed, pruneOtherReels } from '../reels/engine-disk.js';
import { masteredText, prepareEngineAudio } from '../reels/engine-audio.js';
import { runEngine, verifyVideoOutput } from '../reels/engine-runner.js';
import { snapshotSpecClosure } from '../reels/engine-snapshot.js';
import { MOUTH_SCHEDULE_TARGET, loadEngineSpec, specPathProblem } from '../reels/engine-spec.js';
import { engineTimeline } from '../reels/engine-timeline.js';
import { produceShotSound } from '../reels/shot-sound-producer.js';
import { resolveRange, snapDur } from '../reels/engine/lib/range.mjs';
import { reelsProjectsRoot, validateReelsPaths } from '../web/reels-paths.js';
import { reelsRenderJob } from './reels-render.js';
import { pruneSounds, shotSoundStep, soundDirOf } from './shot-sound-step.js';
import { maxRunFor } from './worker.js';

export const SNAPSHOT_FOLDER = '_snap';
// The worker stops any engine.reels job after 90 minutes (worker.js): these leave room for the steps around the render.
export const ENGINE_TIMEOUTS = Object.freeze({ dryRun: 60_000, preview: 30 * 60_000, master: 30 * 60_000, full: 70 * 60_000 }); // master: to be tuned after the first real one (P06 S5b)
export const LOCK_GRACE_MS = 60_000; // after the lock wait, the engine needs a moment to say "busy" before the run's time limit
const WORKER_MARGIN_MS = 3 * 60_000; // the engine run ends this long before the worker's own limit (that one ends the job as job_timeout, not retried)
// The job event that says the finished video is being filed. From here Stop is refused (the cancel route looks for this exact text): a
// cancel in the middle of the filing could leave a filed render without its quality check queued.
export const FILING_EVENT = 'Filing the finished video. From here the job can no longer be stopped.';
const RETRY_LATER_SEC = 300;
const MB = 1024 * 1024;
export const SWEEP_AGE_MS = Object.freeze({ job: 10 * 60_000, startup: 2 * 3_600_000 }); // a snapshot folder this old is not in use (an estimate takes a minute)
export const PREVIEW_PARTS = Object.freeze(['make', 'preview.mp4']); // R3-PORT-4: the preview route serves exactly this file
export const MASTER_PARTS = Object.freeze(['make', 'master.mp4']); // P06 C1: the full-size picture a master job keeps; it is saved to a line by hand (src/looks/shot-promote.js), never filed
export const MASTER_TEMP = 'master.part.mp4'; // written first, renamed after the checks. Never 'make/master.mp4', which is all a saved shot may name, so it can never be promoted

// ---- the payload ----

const text = (max) => z.string().min(1).max(max);
const flag = z.boolean().optional();
const PAYLOAD = z.object({
  projectDir: text(500),
  specFile: text(500),
  mode: z.enum(['preview', 'full', 'master']),
  importFile: text(500).optional(),
  contentId: text(80).nullish(),
  disclosureProfile: z.object({ syntheticPresenter: flag, aiTwin: flag, syntheticVoice: flag, animated: flag }).strict().nullish(),
  range: z.object({ start: z.number().finite().min(0), end: z.number().finite().min(0) }).strict().optional(), // Slice 1A: an exact range preview (seconds of the reel)
  // A master (P06 C1) records the sha256 of its spec file and the length of its shot as they were when it was queued: a later start of the same line
  // rewrites that spec file, and saving the master to a line (src/looks/shot-promote.js) must use what the master was made from.
  specSha256: z.string().regex(/^[0-9a-f]{64}$/).optional(),
  specSeconds: z.number().finite().positive().optional(),
  // P10 E1: a gauge or comparison shot names its object (the kind and the 8 hex letters of its key). An app that does not know the field refuses the job, so a rollback must cancel these first.
  object: z.object({ type: z.enum(['gauge', 'compare']), key: z.string().regex(/^[0-9a-f]{8}$/) }).strict().optional(),
}).strict();

function parsePayload(payload) {
  const parsed = PAYLOAD.safeParse(payload);
  if (parsed.success) return parsed.data;
  const where = parsed.error.issues.slice(0, 3).map((i) => (i.path.length ? i.path.join('.') : (i.keys ?? ['(payload)']).join(', ')).slice(0, 40));
  throw invalid(`The reel job settings are not valid (${where.join('; ')})`);
}

// ---- the reel folder and the reel id ----

/** True when `target` is strictly inside `base`, judged from the TEXT of the two paths alone (no disk access; case ignored on Windows). */
export function insideText(base, target) {
  const fold = process.platform === 'win32' ? (p) => p.toLowerCase() : (p) => p;
  const rel = path.relative(fold(path.resolve(base)), fold(path.resolve(target)));
  return rel !== '' && rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
}

/**
 * The real path of the reel folder, which must be strictly inside the reels folder (links are resolved first). The text of the path
 * is judged BEFORE the disk is asked about it, so a folder outside the reels folder gets the same answer whether it exists or not.
 */
function checkProject(projectDir, root) {
  if (!root) throw invalid('Reel render is not enabled on this instance');
  if (!path.isAbsolute(projectDir) || /^[\\/]{2}/.test(projectDir)) throw invalid('The reel folder must be a full path on a drive');
  let real;
  let realRoot;
  try {
    realRoot = fs.realpathSync.native(root);
  } catch {
    throw invalid('The reel folder is not there');
  }
  if (!insideText(root, projectDir) && !insideText(realRoot, projectDir)) throw invalid('The reel folder must be inside the reels folder');
  try {
    real = fs.realpathSync.native(projectDir);
  } catch {
    throw invalid('The reel folder is not there');
  }
  const rel = path.relative(realRoot, real);
  if (rel === '' || rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) throw invalid('The reel folder must be inside the reels folder');
  return real;
}

/** The engine reel id: folder name (lower case, letters, digits, "_" and "-" only) + 6 hex of sha1(real project path + spec name; case ignored on Windows). */
export function stableReelId(realProject, specName) {
  const abs = path.resolve(realProject);
  const fold = process.platform === 'win32' ? (s) => s.toLowerCase() : (s) => s;
  const folder = path.basename(abs).replace(/[^A-Za-z0-9_-]/g, '_').replace(/^[_-]+/, '').slice(0, 56).toLowerCase() || 'reel'; // lower case: renaming bijli to Bijli must not change the id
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
  return { validated, importRel, mixRel: mix.to };
}

/** Everything that can be checked without touching the disk. Throws before any folder is made. Exported (R3-PORT-4) so the route checks a request with the job's own rules before it queues one. */
export function prepare({ payload, settings, reelsRoot, _tools, _env }) {
  const p = parsePayload(payload);
  const config = resolveEngineConfig({ settings: settings?.engineReels, tools: _tools, env: _env });
  if (!config.enabled) throw new AppError('engine_disabled', 'Turn on Reel engine in Settings first.', { status: 409, retryable: false, hint: 'Settings, Reel engine.' });
  const project = checkProject(p.projectDir, reelsRoot);
  const loaded = loadEngineSpec({ projectDir: project, specFile: p.specFile });
  const full = p.mode === 'full' ? fullPaths(p, loaded, project, reelsRoot) : null;
  const range = p.range ? previewRange(p, loaded.spec) : null;
  return Object.freeze({ p, mode: p.mode, config, project, loaded, full, range, reelId: stableReelId(project, loaded.specName) });
}

/**
 * Slice 1A: the start and end of a range preview resolved to whole frames by the engine's own rule (vendored lib/range.mjs: frames
 * round(a * fps) .. round(b * fps) - 1, on the reel's frame-grid length), so the app refuses exactly what the engine would refuse.
 */
function previewRange(p, spec) {
  if (p.mode !== 'preview') throw invalid('Only a preview can show a part of the reel (a start and an end)');
  const fps = spec.fps ?? 30;
  // plain decimal seconds (review fix LOW 10): String(1e-7) is "1e-7", which the engine's a:b reader refuses and an error would quote
  const plain = (n) => n.toFixed(9).replace(/\.?0+$/, '');
  const text = `${plain(p.range.start)}:${plain(p.range.end)}`;
  try {
    return Object.freeze({ ...resolveRange(text, { dur: snapDur(spec.duration, fps), fps }), fps, text });
  } catch (err) {
    const why = String(err.message).replace(/^--range [^ ]+: /, '').replace(/\d+(\.\d+)?e[-+]?\d+/gi, (x) => plain(Number(x)));
    throw invalid(`The part of the reel to preview (from ${plain(p.range.start)} s to ${plain(p.range.end)} s) is not valid: ${why}`);
  }
}

/** Where a range preview lives: <scratch>/<reel id>/runs/range-<f0>-<f1>/preview.mp4 (never make/, never the window cache; one folder per range). */
export const rangePreviewParts = (r) => Object.freeze(['runs', `range-${r.f0}-${r.f1}`, 'preview.mp4']);

async function checkMemory(config, freeMemory) {
  const free = await freeMemory();
  if (Number.isFinite(free) && free >= config.minFreeMemoryMB) return;
  const have = Number.isFinite(free) ? ` (${Math.round(free)} MB free, needs ${config.minFreeMemoryMB} MB)` : '';
  throw new AppError('engine_low_memory', `Not enough free memory to render${have}. Close other programs. The app will try again in about 5 minutes.`, {
    status: 503, retryable: true, hint: 'Close other programs to free memory.', details: { retryAfterSec: RETRY_LATER_SEC },
  });
}

// ---- steps with the engine ----

/**
 * The lock wait and the time limit of the render run. The limit is the render budget PLUS the whole lock wait (plus a minute to say
 * "busy"), so a busy engine ends the run as engine_busy (retried) and not as engine_timeout (not retried). A wait that would push
 * the run past the worker's limit is shortened to fit; `shortened` says so.
 */
export function renderLimits(mode, wantedWaitMin) {
  const room = Math.floor((maxRunFor('engine.reels') - WORKER_MARGIN_MS - LOCK_GRACE_MS - ENGINE_TIMEOUTS[mode]) / 60_000);
  const lockWaitMin = Math.max(0, Math.min(wantedWaitMin, room));
  return Object.freeze({ lockWaitMin, timeoutMs: ENGINE_TIMEOUTS[mode] + lockWaitMin * 60_000 + LOCK_GRACE_MS, shortened: lockWaitMin < wantedWaitMin });
}

const bad = (message) => new AppError('engine_bad_result', message, { status: 502, retryable: false, hint: 'Run the render again.' });
const summary = (r) => ({ windows: { ...r.windows }, minutes: Math.round(((r.secs ?? 0) / 60) * 10) / 10, gpu: r.gpu?.used ?? null });

/** A dry run: how many windows the reel has and how many are already in the cache. */
async function measure(job, snap, { run, signal }) {
  // a range preview plans only the windows its part touches (Slice 1A review fix): a 2 s part of a cold long reel must not ask for the whole reel's disk
  const part = job.range ? { from: job.range.start, to: job.range.end } : {};
  const { result } = await run({ tool: 'render', specFile: snap.specFile, reelId: job.reelId, options: { dryRun: true, preview: job.mode === 'preview', ...part }, config: job.config, timeoutMs: ENGINE_TIMEOUTS.dryRun, signal, log: () => {} });
  const w = result.windows;
  if (!w) throw bad('The reel engine did not say how many windows the reel has.');
  // Without a mouth schedule file the engine builds one first, and then every window key changes: plan for all windows.
  const scheduleThere = snap.files.some((f) => f.rel === MOUTH_SCHEDULE_TARGET);
  return Object.freeze({ total: w.total, toRender: scheduleThere ? Math.max(0, w.total - w.cached) : w.total });
}

function previewWav(loaded) {
  for (const field of ['audio.mix', 'audio.voice', 'mouth.vo']) {
    const file = loaded.files.find((f) => f.field === field && /\.wav$/i.test(f.to));
    if (file) return { rel: file.to, mode: field === 'audio.mix' ? 'mix' : 'voice' };
  }
  return null;
}

function makeRoom(job, plan, snap, { _freeMB, _dirs }, log) {
  const perWindowMB = DISK.windowMB[job.mode === 'preview' ? 'preview' : 'full']; // a master is full size too
  const assemblies = job.mode === 'preview' && previewWav(job.loaded) ? 2 : 1;
  const { pruned } = ensureDiskBudget({
    keepReelId: job.reelId, scratchDir: job.config.scratchDir, ..._dirs, freeMB: _freeMB, minFreeDiskMB: job.config.minFreeDiskMB,
    windowsToRender: plan.toRender, perWindowMB, videoMB: Math.ceil(assemblies * plan.total * perWindowMB), keepFinal: job.mode === 'full', snapshotMB: snap.totalBytes / MB,
  });
  if (pruned.length) log(`Freed disk space by removing the cache of ${pruned.length} other ${pruned.length === 1 ? 'reel' : 'reels'}`, null, 'info');
}

/** Runs the render. Returns { result, video }: the engine's RESULT and the video it made, checked ({ file, bytes, sha256 }). */
async function renderReel(job, snap, outFile, { run, log, signal }) {
  const limits = renderLimits(job.mode, job.config.lockWaitMinutes);
  if (limits.shortened) log(`The wait for the render lock was shortened to ${limits.lockWaitMin} minutes so the render can finish inside the time limit of the job`, null, 'warn');
  const options = { out: outFile, preview: job.mode === 'preview', prune: true, gate: job.mode === 'full' ? 'on' : 'warn', lockWaitMin: limits.lockWaitMin };
  const { result } = await run({ tool: 'render', specFile: snap.specFile, reelId: job.reelId, options, config: job.config, timeoutMs: limits.timeoutMs, signal, log });
  return { result, video: verifyVideoOutput(result, outFile) };
}

export const RANGE_RUNS_KEPT = 3;
const RANGE_DIR = /^range-\d{1,7}-\d{1,7}$/;

/**
 * Slice 1A review fix (disk): after a good range preview, its picture-only work file goes, and only the newest RANGE_RUNS_KEPT
 * range folders of the reel stay (the new one always). Only real folders named range-<f0>-<f1> directly in <reel>/runs are removed:
 * never a link (not followed, not removed), never make/ (the last final output) or win/ (the window cache). Never throws.
 */
function tidyRangeRuns(runsDir, keepName, log, rm = fs.rmSync) {
  quietly(log, 'Could not remove the picture-only work file of the preview', () => rm(path.join(runsDir, keepName, 'preview-video.mp4'), { force: true }));
  const dirs = quietly(log, 'Could not list older range previews', () => fs.readdirSync(runsDir, { withFileTypes: true })
    .filter((e) => e.isDirectory() && !e.isSymbolicLink() && RANGE_DIR.test(e.name) && e.name !== keepName)
    .map((e) => ({ name: e.name, at: fs.lstatSync(path.join(runsDir, e.name)).mtimeMs }))
    .sort((a, b) => b.at - a.at)) ?? [];
  // one try per folder: a folder another program holds (EBUSY, EPERM) is a warning, and the others are still removed
  for (const old of dirs.slice(RANGE_RUNS_KEPT - 1)) {
    quietly(log, `Could not remove the older range preview ${old.name}`, () => {
      const dir = path.join(runsDir, old.name);
      const st = fs.lstatSync(dir);
      if (st.isDirectory() && !st.isSymbolicLink()) rm(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 });
    });
  }
}

/**
 * Slice 1A: the exact range preview (the engine's preview.mjs): cached windows reused, the picture cut to frames [f0, f1) with its
 * first frame at 0, the spec's mix (else voice) cut to the same frames. Written into the range's own run folder.
 */
async function renderRangePreview(job, snap, ctx) {
  const parts = rangePreviewParts(job.range);
  const runDir = path.join(job.config.scratchDir, job.reelId, ...parts.slice(0, -1));
  const out = path.join(runDir, parts.at(-1));
  fs.rmSync(out, { force: true }); // a failed render must never show the old preview of this range
  const limits = renderLimits('preview', job.config.lockWaitMinutes);
  if (limits.shortened) ctx.log(`The wait for the render lock was shortened to ${limits.lockWaitMin} minutes so the render can finish inside the time limit of the job`, null, 'warn');
  const options = { range: job.range.text, runDir, preview: true, gate: 'warn', lockWaitMin: limits.lockWaitMin };
  const { result } = await ctx.run({ tool: 'preview', specFile: snap.specFile, reelId: job.reelId, options, config: job.config, timeoutMs: limits.timeoutMs, signal: ctx.signal, log: ctx.log });
  const r = result.range;
  if (!r || r.f0 !== job.range.f0 || r.f1 !== job.range.f1 || r.fps !== job.range.fps) throw bad('The reel engine made another part of the reel than the one asked for.');
  const video = verifyVideoOutput(result, out, { kind: 'preview' });
  tidyRangeRuns(path.dirname(runDir), path.basename(runDir), ctx.log, ctx.rmRun);
  const audioMode = result.audio?.mode ?? 'none';
  const field = job.loaded.files.find((f) => f.field === 'audio.mix') ? 'mix' : job.loaded.files.find((f) => f.field === 'audio.voice') ? 'voice' : 'none';
  return Object.freeze({
    mode: 'preview', reelId: job.reelId, previewFile: parts.join('/'), runFolder: parts.slice(0, -1).join('/'),
    range: { f0: r.f0, f1: r.f1, frames: r.frames, start: r.start, end: r.end, fps: r.fps }, previewAudio: audioMode === 'none' ? 'none' : field, audioMode,
    bytes: video.bytes, sha256: video.sha256, ...summary(result), ...kitOfRun(),
  });
}

async function renderPreview(job, snap, ctx) {
  if (job.range) return renderRangePreview(job, snap, ctx);
  const out = path.join(job.config.scratchDir, job.reelId, ...PREVIEW_PARTS);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.rmSync(out, { force: true }); // a failed render must never show the old preview
  const sound = previewWav(job.loaded);
  // a NEW random folder (mkdtemp) for the picture: a fixed name in snap.dir could be a file the spec named and copied in
  // (security review, 22 Nov); same pattern as the full mode's audio work folder
  const picture = sound ? path.join(fs.mkdtempSync(path.join(snap.dir, '.app-preview-')), 'picture.mp4') : out;
  const { result, video } = await renderReel(job, snap, picture, ctx);
  if (!sound) return previewResult(job, result, video, 'none');

  const temp = path.join(path.dirname(out), `.preview-${crypto.randomBytes(8).toString('hex')}.mp4`);
  try {
    ctx.log('Adding sound to the preview');
    await ctx.muxPreview(picture, path.join(snap.dir, ...sound.rel.split('/')), temp, ctx.signal);
    const final = { bytes: fs.statSync(temp).size, sha256: await sha256File(temp) };
    ctx.signal?.throwIfAborted();
    fs.renameSync(temp, out);
    return previewResult(job, result, final, sound.mode);
  } catch (err) {
    // A cancel stops the job. Any other sound failure keeps the picture the engine already rendered (minutes of work) as a
    // picture-only preview and says why, instead of failing the whole preview over its WAV.
    if (ctx.signal?.aborted) throw err;
    ctx.log(`${err?.message || 'The sound could not be added.'} Showing the picture-only preview.`, null, 'warn');
    keepPicture(picture, out);
    // measured from the file now in place (as the sound path does), not the runner's reported numbers
    return previewResult(job, result, { bytes: fs.statSync(out).size, sha256: await sha256File(out) }, 'failed');
  } finally {
    quietly(ctx.log, 'Could not remove the temporary preview', () => fs.rmSync(temp, { force: true }));
  }
}

const frameRateOf = (stream) => {
  const [a, b] = String(stream?.avg_frame_rate ?? stream?.r_frame_rate ?? '').split('/').map(Number);
  return Number.isFinite(a) && Number.isFinite(b) && b > 0 ? a / b : null;
};

/** ffprobe says the file is a full-size silent picture: one 1080x1920 video stream at 30 frames a second, no audio stream, with a length. */
async function checkMasterFile(file, probeFile) {
  const refuse = () => bad('The reel engine made a video that is not a full-size silent picture (1080 by 1920, 30 frames a second).');
  let info;
  try {
    info = await probeFile(file);
  } catch {
    throw refuse();
  }
  const streams = Array.isArray(info?.streams) ? info.streams : [];
  const video = streams.filter((s) => s?.codec_type === 'video');
  const length = Number(info?.format?.duration);
  const fps = frameRateOf(video[0]);
  if (video.length !== 1 || video[0].width !== 1080 || video[0].height !== 1920 || streams.some((x) => x?.codec_type === 'audio') || !(Math.abs(fps - 30) < 0.01) || !(length > 0)) throw refuse();
}

/**
 * P06 C1: the full-size picture of one line (no range, no sound, nothing filed, nothing queued after it). The engine writes
 * make/master.part.mp4; only after ffprobe (1080x1920, 30 fps, no sound) and the sha256 pass is it renamed to make/master.mp4. On any
 * failure the temporary file is removed and the job fails, so a half-written file is never taken for a master.
 */
async function renderMaster(job, snap, ctx) {
  const out = path.join(job.config.scratchDir, job.reelId, ...MASTER_PARTS);
  const part = path.join(path.dirname(out), MASTER_TEMP);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.rmSync(part, { force: true }); // a part an earlier run left is not this run's
  let done = false;
  try {
    const { result, video } = await renderReel(job, snap, part, ctx);
    await checkMasterFile(part, ctx.probeFile);
    const sha256 = await sha256File(part);
    if (video.sha256 && video.sha256 !== sha256) throw bad('The video file does not match what the reel engine reported.');
    const sound = await shotSoundStep(job, snap, ctx, { picture: part, jobId: ctx.jobId }); // a repair shot gets its own sound; any other master: null
    ctx.signal?.throwIfAborted();
    fs.renameSync(part, out);
    done = true;
    quietly(ctx.log, 'Could not remove the sound of an older shot', () => pruneSounds(job, ctx.jobId));
    return Object.freeze({ mode: 'master', reelId: job.reelId, masterFile: MASTER_PARTS.join('/'), bytes: video.bytes, sha256, ...(sound ?? {}), ...summary(result), ...kitOfRun() });
  } finally {
    quietly(ctx.log, 'Could not remove the temporary full-size file', () => fs.rmSync(part, { force: true }));
    if (!done) quietly(ctx.log, 'Could not remove the sound of the stopped job', () => fs.rmSync(soundDirOf(job, ctx.jobId), { recursive: true, force: true }));
  }
}

// Move the rendered picture into the preview's place (same drive: a rename; else a copy).
function keepPicture(picture, out) {
  try { fs.renameSync(picture, out); } catch { fs.copyFileSync(picture, out); }
}

/** { kit }: which kit drew it, kept in the job's result (and with the saved shot); nothing when it cannot be read. */
const kitOfRun = () => { const kit = kitId(); return kit ? { kit } : {}; };
// The preview route checks these bytes and the SHA-256 against the file in the reel cache.
function previewResult(job, result, video, previewAudio) {
  return Object.freeze({ mode: 'preview', reelId: job.reelId, previewFile: PREVIEW_PARTS.join('/'),
    bytes: video.bytes, sha256: video.sha256, previewAudio, ...summary(result), ...kitOfRun() });
}

async function muxPreview(picture, wav, out, signal) {
  try {
    // The engine's picture starts at t=0. A short WAV must not cut off the picture. Both inputs are forced to their real
    // format and to local files only, so neither can be read as a playlist / concat list that pulls in other files or the network.
    await ffmpeg(['-nostdin', '-v', 'error', '-protocol_whitelist', 'file', '-f', 'mp4', '-i', picture,
      '-protocol_whitelist', 'file', '-f', 'wav', '-i', wav,
      '-map', '0:v:0', '-map', '1:a:0', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k',
      '-af', 'apad', '-shortest', '-movflags', '+faststart', out], { timeoutMs: 90_000, signal });
  } catch (err) {
    if (signal?.aborted) throw err;
    // keep ffmpeg's own reason (its last line, no absolute paths, short): "the job log says why" must be true (code review, 22 Nov)
    const why = cleanText(stripAbsPaths(String(err?.message ?? '').trim().split(/\r?\n/).pop() || 'unknown error'), 160);
    throw new AppError('engine_assemble_failed', `The preview picture rendered, but its WAV could not be added (${why}). Check the audio file in the reel spec and make the preview again.`, { retryable: false });
  }
}

/**
 * Full mode, before any window: the premixed audio is measured and, when needed, mastered into the snapshot (never the reel folder).
 * The work folder is NEW with a random name (mkdtemp), so it can never be a file the spec named; it goes with the snapshot.
 */
async function checkAudio(job, snap, ctx) {
  const workDir = fs.mkdtempSync(path.join(snap.dir, '.app-audio-'));
  const audio = await ctx.prepareAudio({ wav: path.join(snap.dir, ...job.full.mixRel.split('/')), workDir, signal: ctx.signal });
  if (audio.mastered) ctx.log(masteredText(audio.mastered), null, 'info');
  return audio;
}

async function renderFull(job, snap, ctx, audio) {
  const outFile = path.join(snap.dir, 'out', 'render.mp4');
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  let rendered = null;
  const { validated } = job.full;
  // Slice 1A: the exact timeline of this cut (the sanitised spec's segments and words): the filing step binds it to the MP4 in a receipt
  const { timeline, problem } = engineTimeline(job.loaded.spec);
  if (problem) ctx.log(`The reel's parts could not be read as one timeline (${problem}): the video is filed without scene times.`, null, 'warn');
  const filed = await ctx.importer({
    ...(timeline ? { engineTimeline: timeline } : {}),
    db: ctx.db, settings: ctx.settings, projectDir: job.project, voiceFile: validated.voiceFile, specFile: validated.specFile,
    contentId: job.p.contentId ?? undefined, disclosureProfile: job.p.disclosureProfile ?? null,
    premixedAudio: true, ...(audio.mastered ? { premixedAudioFile: audio.file } : {}), jobId: ctx.jobId, log: ctx.log, signal: ctx.signal,
    _validatePaths: () => validated, _snapshotProject: () => snap.dir,
    renderer: async () => {
      rendered = (await renderReel(job, snap, outFile, ctx)).result;
      ctx.log(FILING_EVENT, null, 'info'); // the filing steps start now: the cancel route refuses from here
      return { outFile };
    },
  });
  if (!rendered) throw bad('The reel engine was not run.');
  return Object.freeze({ mode: 'full', ...filed, reelId: job.reelId, ...summary(rendered), ...(audio.mastered ? { audioMastered: audio.mastered } : {}) });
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

/**
 * Remove snapshot folders under <scratch>/_snap that nobody can be using: last touched `minAgeMs` ago or earlier (the app stopped
 * in the middle of a render, or an estimate was cut off). Only one worker runs, and an estimate takes about a minute, so a folder
 * that old is a leftover. Only folders are removed; never a link. Never throws. Returns the number removed.
 */
export function sweepSnapshots(scratchDir, { minAgeMs, now = Date.now(), log = () => {} } = {}) {
  const root = path.join(scratchDir, SNAPSHOT_FOLDER);
  let removed = 0;
  try {
    for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
      const dir = path.join(root, entry.name);
      const st = fs.lstatSync(dir);
      if (!st.isDirectory() || st.isSymbolicLink() || now - st.mtimeMs < minAgeMs) continue;
      try {
        fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
        removed += 1;
      } catch (err) {
        log(`Could not remove an old temporary copy of a reel (${String(err?.code ?? 'error').slice(0, 20)})`, null, 'warn');
      }
    }
  } catch { /* no snapshot folder yet, or it cannot be read: nothing to sweep */ }
  return removed;
}

/**
 * At app start-up: the same sweep, for folders two hours old or older (nothing runs yet, but a second app instance might: a younger
 * folder stays). Covers the copies an estimate left too. Never throws; a setting or folder that is wrong means there is nothing to sweep.
 */
export function sweepSnapshotsAtStartup({ settings, log = () => {}, _tools, _env } = {}) {
  try {
    const config = resolveEngineConfig({ settings: settings?.engineReels, tools: _tools, env: _env });
    const n = sweepSnapshots(config.scratchDir, { minAgeMs: SWEEP_AGE_MS.startup, log });
    if (n) log(`Removed ${n} old temporary ${n === 1 ? 'copy' : 'copies'} of reels left by an earlier run`, null, 'info');
    return n;
  } catch {
    return 0;
  }
}

/** After a good run: keep the caches of all reels together under the size limit (this reel's is never removed). */
function tidyCaches(job, log) {
  const r = quietly(log, 'Could not clean old reel caches', () => pruneOtherReels({ scratchDir: job.config.scratchDir, keepReelId: job.reelId, cacheMaxMB: job.config.cacheMaxMB }));
  if (r?.removed.length) log(`Removed the cache of ${r.removed.length} old ${r.removed.length === 1 ? 'reel' : 'reels'} to keep the cache under ${job.config.cacheMaxMB} MB`, null, 'info');
}

/**
 * One job per reel: another engine.reels job for the same reel folder and spec that is RUNNING, or is queued or paused and older,
 * ends this one (the route refuses a second press too; this catches a job that came in another way). The older one is kept, so a
 * job waiting for its retry is not killed by a newer press. Skipped without a database or a job id (nothing to compare with).
 */
function assertOnlyJob({ db, jobId }, job) {
  if (!db || !jobId) return;
  const nocase = process.platform === 'win32' ? ' COLLATE NOCASE' : '';
  const specFile = path.join(job.project, job.loaded.specName);
  const mine = db.get('SELECT created_at FROM jobs WHERE id = ?', jobId)?.created_at ?? null;
  const other = db.get(
    `SELECT id FROM jobs WHERE type = 'engine.reels' AND id != ? AND status IN ('queued', 'running', 'paused')
       AND json_extract(payload_json, '$.projectDir')${nocase} IN (?, ?) AND json_extract(payload_json, '$.specFile')${nocase} IN (?, ?)
       AND (status = 'running' OR created_at < ? OR (created_at = ? AND id < ?)) LIMIT 1`,
    jobId, job.project, job.p.projectDir, specFile, job.p.specFile, mine, mine, jobId,
  );
  if (other) throw new AppError('engine_job_exists', 'This reel already has another job that is waiting or running, so this one was stopped.', { status: 409, retryable: false, hint: 'Wait for the other job to finish, or stop it first.' });
}

/** An error that is not one of ours (a raw file system error, a bug, text thrown by a scene) in plain words: cut, no control characters, no path. */
function plainError(err, signal) {
  if (err instanceof AppError || signal?.aborted) return err; // our own words; a cancel is the signal's own reason
  const code = String(err?.code ?? '').replace(/[^A-Za-z0-9_]/g, '').slice(0, 20);
  const detail = cleanText(err?.message, 200);
  return new AppError('engine_internal', `The reel job stopped on an unexpected problem${code ? ` (${code})` : ''}.${detail ? ` Detail: ${detail}` : ''}`, {
    status: 500, retryable: false, hint: 'Try again. If it keeps happening, check the reel folder and the free disk space.',
  });
}

/**
 * Run one engine.reels job. opts: { db, settings, payload, log, signal, reelsRoot, jobId }. The `_` options are for tests:
 * _run, _import, _prepareAudio, _muxPreview, _rmRun (removing old range folders), _freeCommitMb, _freeMB, _dirs ({ mediaDir, systemDir }), _tools, _env.
 */
export async function engineReelsJob(opts) {
  try {
    return await runJob(opts);
  } catch (err) {
    throw plainError(err, opts.signal ?? jobSignal());
  }
}

async function runJob(opts) {
  const { db, settings, log = () => {}, signal = jobSignal(), reelsRoot = reelsProjectsRoot(), jobId = null } = opts;
  const ctx = { db, settings, log, signal, jobId, run: opts._run ?? runEngine, importer: opts._import ?? reelsRenderJob, prepareAudio: opts._prepareAudio ?? prepareEngineAudio, muxPreview: opts._muxPreview ?? muxPreview, rmRun: opts._rmRun ?? fs.rmSync, probeFile: opts._probe ?? probe, soundTools: opts._soundTools, makeSound: opts._makeSound ?? produceShotSound };
  signal?.throwIfAborted();
  const job = prepare({ ...opts, reelsRoot });
  for (const reason of Object.values(job.config.reasons)) log(stripAbsPaths(reason), null, 'warn'); // a value that fell back to its default, and why
  assertOnlyJob(opts, job);
  await checkMemory(job.config, opts._freeCommitMb ?? freeCommitMb);
  signal?.throwIfAborted();
  const swept = sweepSnapshots(job.config.scratchDir, { minAgeMs: SWEEP_AGE_MS.job, log });
  if (swept) log(`Removed ${swept} old temporary ${swept === 1 ? 'copy' : 'copies'} of reels left by an earlier run`, null, 'info');
  const dest = path.join(job.config.scratchDir, SNAPSHOT_FOLDER, `${job.reelId}-${Date.now().toString(36)}-${crypto.randomBytes(4).toString('hex')}`);
  try {
    const toCopy = job.full ? { ...job.loaded, files: [...job.loaded.files, { field: 'importFile', kind: 'ref', from: job.full.importRel, to: job.full.importRel }] } : job.loaded;
    const snap = snapshotSpecClosure({ projectDir: job.project, loaded: toCopy, destDir: dest });
    log(`Copied ${snap.files.length} files of the reel for the render`, null, 'info');
    quietly(log, 'Could not mark the reel cache as used', () => markReelUsed(job.config.scratchDir, job.reelId));
    signal?.throwIfAborted();
    const plan = await measure(job, snap, ctx);
    signal?.throwIfAborted();
    makeRoom(job, plan, snap, opts, log);
    signal?.throwIfAborted();
    const audio = job.full ? await checkAudio(job, snap, ctx) : null;
    signal?.throwIfAborted();
    const out = job.mode === 'preview' ? await renderPreview(job, snap, ctx) : job.mode === 'master' ? await renderMaster(job, snap, ctx) : await renderFull(job, snap, ctx, audio);
    tidyCaches(job, log);
    return out;
  } finally {
    removeSnapshot(dest, log);
  }
}
