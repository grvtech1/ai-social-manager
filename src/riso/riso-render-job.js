// riso.render job: snapshot → sync --pack → build-timeline → events → score → readcheck → render → mux.
// Payload: { episodeId, engineSha, voiceDir }
//
// Security:
//   - All child spawns: shell: false, windowsHide: true, cwd resolved.
//   - Python: risoPythonExe from local-tools; flags -E -B -X utf8 always.
//   - Abort signal is forwarded to the render child (the one lock owner); kill tree on cancel.
//   - Lock is NOT held by the app — the render child (render.mjs) owns it via RISO_JOB_ID.
//   - Cleanup (rmSync scratchDir) on every exit path.
//   - Low disk: not retried (maxAttempts: 1).
//   - M2: minimal env for all child spawns — no process.env spread.
//
// Pipeline matches build.sh + Phase 4 build.js (a67f2ff):
//   1. snapshotEpisode
//   2. node <engineDir>/sync.mjs <stageDir> --pack <engineSha>
//   3. node <stageDir>/build-timeline.mjs <voiceDirAbs>
//   4. node <lemoLib>/core/render/events.mjs <stageDir> --size 1080x1920 --out <outDir>/events.json
//   5. python -E -B -X utf8 <stageDir>/score.py <tl> <outDir>/events.json <outDir>/mix.wav <voiceDirAbs>/vo.wav
//   6. node <lemoLib>/core/render/readcheck.mjs <stageDir> --size 1080x1920
//   7. node <stageDir>/render.mjs <outDir> <workers> --segments-only --progress  (cwd=stageDir)
//   8. node <stageDir>/mux.mjs <outDir>/segments.txt <outDir>/mix.wav <outDir>/final.mp4
import fs from 'node:fs';
import path from 'node:path';
import { snapshotEpisode } from './engine/snapshot.js';
import { soundEnv } from './timeline/sound-env.js';
import { checkRisoDisk } from './engine/disk.js';
import { getActivePack, copyVerifiedPackToDir } from './engine/pack.js';
import { getEpisodeById, insertStep, updateStep, setStepOutRel } from './steps-store.js';
import { reelsProjectsRoot } from '../web/reels-paths.js';
import { localTools } from '../core/local-tools.js';
import { paths } from '../config.js';
import { stripAbsPaths } from '../core/strip-paths.js';
import { AppError } from '../core/errors.js';
import { risoScratchBase, toScratchRel } from './render/scratch-paths.js';
import { runRender, runChild, buildRenderArgs, buildRenderEnv, baseChildEnv, chooseWorkers } from './render/run-render.js';
import { runMux } from './render/mux.js';
import { freeMBOf } from '../reels/engine-disk.js';
import { enqueue } from '../jobs/queue.js';

const STEP_TIMEOUT = {
  sync: 30_000,
  buildTimeline: 90_000,
  events: 60_000,
  score: 60_000,
  readcheck: 60_000,
};
const RENDER_TIMEOUT_MS = 90 * 60_000; // 90 minutes
const HEX12_RE = /^[0-9a-f]{12}$/;

function strictlyInside(parent, child) {
  const fold = process.platform === 'win32' ? (s) => s.toLowerCase() : (s) => s;
  const rel = path.relative(fold(parent), fold(child));
  return rel !== '' && rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
}

/** Minimal env for child spawns — avoids leaking host credentials/tokens. */
function minEnv(extra = {}) {
  return { ...baseChildEnv(), ...extra };
}

/** Run one child step with a strict timeout; cancel or timeout kills its whole tree (runChild). */
async function runStep(label, exe, args, { cwd, env, timeoutMs, log, signal }) {
  log(`[riso.render] ${label}`);
  try {
    const { stdout, stderr } = await runChild(exe, args, { cwd, env, timeoutMs, signal });
    const out = (stdout + stderr).slice(0, 500);
    if (out.trim()) log(`[riso.render] ${label}: ${out}`);
  } catch (err) {
    if (err.code === 'riso_child_cancelled') throw new AppError('riso_render_cancelled', 'Render cancelled.', { status: 409, retryable: false });
    const msg = stripAbsPaths(err.message ?? '').slice(0, 400);
    throw new AppError('riso_render_step_failed', `${label} failed: ${msg}`, { status: 500, retryable: false });
  }
}

/**
 * Run the riso.render job.
 * @param {{ episodeId: string, engineSha?: string, voiceDir: string }} payload
 * @param {{ db, getSettings, log?, signal?, job? }} ctx
 * @param {{ _reelsRoot?: string, _signal?: AbortSignal }} opts
 */
export async function risoRenderJob(payload, ctx, opts = {}) {
  const { db, getSettings, log = () => {} } = ctx;
  const { episodeId, voiceDir } = payload;
  if (!voiceDir) throw new AppError('riso_missing_voice', 'voiceDir is required', { status: 422 });

  // 1. Load episode
  const episode = getEpisodeById(db, episodeId);
  if (!episode) throw new AppError('riso_episode_not_found', `Episode not found: ${episodeId}`, { status: 404 });

  // 2. Local tools
  const tools = localTools();
  const { risoWorkDir, risoLibDir, risoPythonExe, risoScratchDir } = tools;
  if (!risoWorkDir) throw new AppError('riso_not_configured', 'risoWorkDir not set in local-tools.json', { status: 409 });
  if (!risoLibDir) throw new AppError('riso_not_configured', 'risoLibDir not set in local-tools.json', { status: 409 });
  if (!risoPythonExe) throw new AppError('riso_not_configured', 'risoPythonExe not set in local-tools.json', { status: 409 });
  const lemoLibDir = risoLibDir;
  const scratchBase = risoScratchBase(tools);

  // 3. Resolve engine pack — M4c: packs live under paths.data, not risoScratchDir
  const settings = getSettings();
  // H1: getActivePack returns {sha12, activatedAt} or null — extract .sha12
  const activeSha = payload.engineSha ?? getActivePack(paths.data)?.sha12;
  if (!activeSha || !HEX12_RE.test(activeSha)) throw new AppError('riso_no_engine', 'No active engine pack. Activate one first.', { status: 409 });
  const enginePackDir = path.join(paths.data, 'riso-engine', activeSha);
  if (!fs.existsSync(enginePackDir)) throw new AppError('riso_no_engine', `Engine pack ${activeSha} not found.`, { status: 409 });

  // 4. Disk check
  const minFreeDiskMB = settings.risoReels?.minFreeDiskMB ?? 1500;
  const diskCheck = checkRisoDisk(scratchBase, { minFreeDiskMB });
  if (!diskCheck.ok) throw new AppError('riso_low_disk', diskCheck.message, { status: 507, retryable: false });

  // 5. Resolve reel folder
  const reelsRoot = opts._reelsRoot ?? reelsProjectsRoot();
  let realRoot;
  try { realRoot = fs.realpathSync.native(reelsRoot); }
  catch { throw new AppError('riso_root_missing', 'Reels root not found', { status: 409 }); }
  const reelDir = path.join(realRoot, episode.reel_rel);
  let realReelDir;
  try { realReelDir = fs.realpathSync.native(reelDir); }
  catch { throw new AppError('riso_reel_missing', 'Reel folder not found', { status: 404 }); }
  if (!strictlyInside(realRoot, realReelDir)) throw new AppError('riso_path_escape', 'Reel outside root', { status: 400 });

  // 6. Create scratch dirs
  const jobId = `render-${episodeId.slice(0, 8)}-${Date.now()}`;
  const scratchDir = path.join(scratchBase, 'jobs', jobId);
  const snapDir = path.join(scratchDir, 'snap');
  const outDir = path.join(scratchDir, 'out');
  fs.mkdirSync(outDir, { recursive: true });

  // 7. Insert step (running) — H2d: record ctx.job?.id
  // An earlier finished video of the same voice and engine steps aside: without this a video whose check did not pass could never be made again.
  const inputKey = `${activeSha}:${voiceDir}:${episodeId}`;
  db.run("UPDATE riso_steps SET status = 'superseded' WHERE episode_id = ? AND kind = 'render' AND input_key = ? AND status = 'done'", episodeId, inputKey);
  const step = insertStep(db, {
    episodeId,
    kind: 'render',
    status: 'running',
    inputKey,
    engineSha: activeSha,
    jobId: ctx.job?.id ?? null,
  });

  // H2c: prefer ctx.signal (set by worker) over opts._signal (set by acceptance scripts)
  const signal = ctx.signal ?? opts._signal;
  let success = false;

  try {
    // 8. Copy pack to job-local packDir (TOCTOU-safe copy)
    log('[riso.render] copying engine pack to job scratch...');
    const jobPackDir = path.join(scratchDir, 'pack');
    await copyVerifiedPackToDir(enginePackDir, jobPackDir);

    // 9. Snapshot episode (creates snapDir/stage with episode files)
    log('[riso.render] snapshotting episode...');
    await snapshotEpisode(realReelDir, snapDir, { acceptedVoiceDir: voiceDir });
    const stageDir = path.join(snapDir, 'stage');

    // 10. sync.mjs --pack (copy engine files into stageDir)
    await runStep('sync', process.execPath, [path.join(jobPackDir, 'sync.mjs'), stageDir, '--pack', activeSha], {
      cwd: stageDir, env: minEnv({ LIB: lemoLibDir }), timeoutMs: STEP_TIMEOUT.sync, log, signal,
    });

    // 11. build-timeline.mjs
    const voiceDirAbs = path.join(snapDir, 'voice', voiceDir);
    await runStep('build-timeline', process.execPath, [path.join(stageDir, 'build-timeline.mjs'), voiceDirAbs], {
      cwd: stageDir,
      env: minEnv({
        LIB: lemoLibDir,
        RISO_WORK: risoWorkDir,
        RISO_RIG_DIR: path.join(risoWorkDir, 'presenter', 'rig', 'muse'),
        RISO_MOUTH_MODULE: path.join(risoWorkDir, 'reels', '_stage', 'presenter', 'mouth-from-voice.mjs'),
      }),
      timeoutMs: STEP_TIMEOUT.buildTimeline,
      log,
      signal,
    });

    // 12. events.mjs
    const eventsOut = path.join(outDir, 'events.json');
    await runStep('events', process.execPath,
      [path.join(lemoLibDir, 'core', 'render', 'events.mjs'), stageDir, '--size', '1080x1920', '--out', eventsOut],
      { cwd: lemoLibDir, env: minEnv({ LIB: lemoLibDir }), timeoutMs: STEP_TIMEOUT.events, log, signal },
    );

    // 13. score.py  — Python -E -B -X utf8 (matches Phase 4 build.js and build.sh)
    const mixWav = path.join(outDir, 'mix.wav');
    const voWav = path.join(snapDir, 'voice', voiceDir, 'vo.wav');
    await runStep('score', risoPythonExe,
      ['-E', '-B', '-X', 'utf8', path.join(stageDir, 'score.py'),
        path.join(stageDir, 'timeline.json'), eventsOut, mixWav, voWav],
      { cwd: stageDir, env: minEnv({ LIB: lemoLibDir, ...soundEnv(stageDir) }), timeoutMs: STEP_TIMEOUT.score, log, signal },
    );

    // 14. readcheck.mjs: advice, which the Timing step shows him. A title that is short on screen, or a reel with no titles, does not stop the video.
    await runStep('readcheck', process.execPath,
      [path.join(lemoLibDir, 'core', 'render', 'readcheck.mjs'), stageDir, '--size', '1080x1920'],
      { cwd: lemoLibDir, env: minEnv({ LIB: lemoLibDir }), timeoutMs: STEP_TIMEOUT.readcheck, log, signal },
    ).catch((err) => {
      if (err.code !== 'riso_render_step_failed') throw err; // a stopped job stops
      log(`[riso.render] ${err.message}`);
    });

    // 15. render.mjs  (child is the lock owner; kill tree on abort/cancel)
    log('[riso.render] starting render...');
    const workers = chooseWorkers(scratchBase, { _freeMBOf: freeMBOf });
    const { exitCode } = await runRender({
      stageDir, outDir, packDir: jobPackDir, reelDir: realReelDir,
      lemoLibDir, workers, signal,
      risoScratch: scratchBase,
      jobId: step.id,
      onLine: (line) => log(`[render] ${line}`),
    });
    if (exitCode !== 0) {
      throw new AppError('riso_render_failed', `render.mjs exited with code ${exitCode}`, { status: 500, retryable: false });
    }

    // 16. mux.mjs
    log('[riso.render] muxing...');
    const segmentsTxt = path.join(outDir, 'segments.txt');
    if (!fs.existsSync(segmentsTxt)) {
      throw new AppError('riso_render_failed', 'segments.txt not written by render.mjs', { status: 500, retryable: false });
    }
    const finalMp4 = path.join(outDir, 'final.mp4');
    await runMux({ stageDir, segmentsTxt, mixWav, outMp4: finalMp4, lemoLibDir, signal });

    // 17. Record output
    // L4: only paths relative to the scratch folder are stored (no drive / user folder in the DB or API)
    const outRel = toScratchRel(scratchBase, outDir);
    setStepOutRel(db, step.id, `scratch:${outRel}`);
    updateStep(db, step.id, { status: 'done', resultJson: { engineSha: activeSha, voiceDir, outRel } });
    success = true;

    // M3c: auto-enqueue gate job after render completes
    enqueue(db, { type: 'riso.gate', payload: { stepId: step.id }, maxAttempts: 1 });

    log('[riso.render] done');
    return { stepId: step.id, outRel };

  } catch (err) {
    updateStep(db, step.id, { status: 'failed', error: stripAbsPaths(err.message ?? '').slice(0, 500) });
    throw err;
  } finally {
    // Cleanup scratch on failure (keep on success: gate job reads from outDir)
    if (!success) {
      try { fs.rmSync(scratchDir, { recursive: true, force: true }); } catch {}
    }
  }
}
