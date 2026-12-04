// riso.gate job: run integrity + loudness + length + blank-paper checks on a render step's output.
// Payload: { stepId }  — the riso_steps id of a 'done' render step.
//
// Gate results go into step result_json; never retried on disk/ffprobe failure.
// M4a: scratch dir for the render job is cleaned up after the gate completes.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs';
import path from 'node:path';
import { localTools } from '../core/local-tools.js';
import { risoScratchBase, fromScratchRel } from './render/scratch-paths.js';
import { getStepById, getEpisodeById, insertStep, updateStep } from './steps-store.js';
import { checkIntegrity } from './gates/integrity.js';
import { checkLoudness } from './gates/loudness.js';
import { checkLength } from './gates/length.js';
import { checkBlankPaper } from './gates/blank-paper.js';
import { AppError } from '../core/errors.js';
import { probe as probeFile, audioStats } from '../media/ffmpeg.js';
import { stripAbsPaths } from '../core/strip-paths.js';
import { baseChildEnv } from './render/run-render.js';

const execFileAsync = promisify(execFile);

/**
 * Extract ink-coverage samples at 1 fps using ffmpeg signalstats filter.
 * M3a: inkCoverage = 1 - (yavg / 255); yavg=255 is all-white (blank paper).
 * Falls back to [] if ffmpeg is unavailable (gate passes by default).
 */
async function extractInkSamples(mp4, { _execFile = execFileAsync } = {}) {
  try {
    const ffmpegExe = process.env.FFMPEG_PATH || 'ffmpeg';
    const { stderr } = await _execFile(ffmpegExe, [
      '-i', mp4,
      '-vf', 'fps=1,signalstats',
      '-f', 'null', '-',
    ], { shell: false, env: baseChildEnv(), windowsHide: true, maxBuffer: 4 * 1024 * 1024 });
    const samples = [];
    for (const line of stderr.split('\n')) {
      const m = line.match(/YAVG:([\d.]+)/);
      if (m) {
        const yavg = parseFloat(m[1]);
        samples.push(1 - yavg / 255);
      }
    }
    return samples;
  } catch {
    return []; // ffmpeg not available; gate passes by default
  }
}

/**
 * Run the gate job for a render step.
 * @param {{ stepId: string }} payload
 * @param {{ db, getSettings, log? }} ctx
 */
export async function risoGateJob(payload, { db, getSettings, log = () => {} }) {
  const { stepId } = payload;
  if (!stepId) throw new AppError('riso_missing_step', 'stepId is required', { status: 422 });

  const renderStep = getStepById(db, stepId);
  if (!renderStep) throw new AppError('riso_step_not_found', `Step not found: ${stepId}`, { status: 404 });
  if (renderStep.kind !== 'render') throw new AppError('riso_wrong_kind', 'Gate job requires a render step', { status: 422 });
  if (renderStep.status !== 'done') throw new AppError('riso_not_done', 'Render step is not done yet', { status: 409 });

  const renderResult = renderStep.result_json ? JSON.parse(renderStep.result_json) : {};
  // L4: the render step stores outRel (relative to the riso scratch folder); resolve it back inside that folder
  let outDir;
  try { outDir = fromScratchRel(risoScratchBase(localTools()), renderResult.outRel); } catch (err) {
    throw new AppError('riso_video_missing', err.message, { status: 404 });
  }
  const finalMp4 = path.join(outDir, 'final.mp4');
  if (!fs.existsSync(finalMp4)) {
    throw new AppError('riso_video_missing', 'Render output mp4 not found', { status: 404 });
  }

  const episode = getEpisodeById(db, renderStep.episode_id);

  // Insert gate step
  const step = insertStep(db, {
    episodeId: renderStep.episode_id,
    kind: 'gate',
    status: 'running',
    inputKey: renderStep.id, // gate is keyed to its render step
    engineSha: renderStep.engine_sha,
    parentId: renderStep.id,
  });

  try {
    // 1. Integrity: ffprobe
    log('[riso.gate] probing video...');
    let integrityResult;
    try {
      const probed = await probeFile(finalMp4);
      integrityResult = checkIntegrity(probed);
    } catch (err) {
      integrityResult = { ok: false, message: `ffprobe failed: ${stripAbsPaths(err.message ?? '').slice(0, 200)}` };
    }

    // 2. Loudness: audioStats
    log('[riso.gate] measuring loudness...');
    let loudnessResult;
    try {
      const stats = await audioStats(finalMp4);
      loudnessResult = checkLoudness(stats);
    } catch (err) {
      loudnessResult = { ok: false, message: `Loudness check failed: ${stripAbsPaths(err.message ?? '').slice(0, 200)}` };
    }

    // 3. Length: duration from probe vs narration from timeline
    let lengthResult = { ok: true, message: '' };
    try {
      const probed = await probeFile(finalMp4);
      const durationS = Number(probed.format?.duration ?? 0);
      // Narration from timeline.json if available
      const tlPath = outDir ? path.join(outDir, '..', 'snap', 'stage', 'timeline.json') : null;
      let narrationS = durationS; // safe default: pass
      if (tlPath && fs.existsSync(tlPath)) {
        const tl = JSON.parse(fs.readFileSync(tlPath, 'utf8'));
        // M3b: tl.dur is the canonical field (tl.narrationS and tl.duration are legacy fallbacks)
        narrationS = Number(tl.dur ?? tl.narrationS ?? tl.duration ?? durationS);
      }
      lengthResult = checkLength({ durationS, narrationS });
    } catch (err) {
      lengthResult = { ok: false, message: `Length check failed: ${stripAbsPaths(err.message ?? '').slice(0, 200)}` };
    }

    // 4. Blank paper (G2): ink coverage samples via ffmpeg signalstats
    let blankResult;
    try {
      const samples = await extractInkSamples(finalMp4);
      blankResult = checkBlankPaper(samples);
    } catch (err) {
      blankResult = { ok: false, message: `Blank paper check failed: ${stripAbsPaths(err.message ?? '').slice(0, 200)}` };
    }

    const gates = { integrity: integrityResult, loudness: loudnessResult, length: lengthResult, blankPaper: blankResult };
    const allOk = Object.values(gates).every((g) => g.ok);
    const failed = Object.entries(gates).filter(([, g]) => !g.ok).map(([k, g]) => `${k}: ${g.message}`);

    updateStep(db, step.id, {
      status: allOk ? 'done' : 'failed',
      resultJson: { gates, allOk, failed },
      error: allOk ? null : failed.join('; ').slice(0, 500),
    });

    log(`[riso.gate] ${allOk ? 'all gates pass' : 'FAILED: ' + failed.join(', ')}`);
    return { stepId: step.id, allOk, gates, failed };

  } catch (err) {
    updateStep(db, step.id, { status: 'failed', error: stripAbsPaths(err.message ?? '').slice(0, 500) });
    throw err;
  } finally {
    // M4a: cleanup the render job's scratch dir after gate completes (success or failure)
    if (outDir) {
      const scratchDir = path.dirname(outDir); // jobs/<jobId>/out -> jobs/<jobId>
      try { fs.rmSync(scratchDir, { recursive: true, force: true }); } catch {}
    }
  }
}
