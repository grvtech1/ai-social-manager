// riso.stills job: capture one still per line and build a contact sheet.
// Payload: { stepId }
// The stepId row (kind='stills') must have a parent timeline step (accepted).
// Outputs are written to reels/<reel>/app/stills/<stepId>/.
// Render stays disabled until a sheet with matching input_key lineage + engine sha is accepted.
import fs from 'node:fs';
import path from 'node:path';

import { getStepById, updateStep, getLiveStep } from '../riso/steps-store.js';
import { getActivePack } from '../riso/engine/pack.js';
import { captureStills } from '../riso/stills/capture.js';
import { stageTreeSha } from '../riso/stills/sheet.js';
import { snapshotEpisode } from '../riso/engine/snapshot.js';
import { localTools } from '../core/local-tools.js';
import { paths } from '../config.js';
import { AppError } from '../core/errors.js';
import { stripAbsPaths } from '../core/strip-paths.js';

/** Overlay engine files into a snapshot stage dir (same logic as timeline/build.js). */
function _overlayEngineFiles(engineDir, stageDir) {
  fs.mkdirSync(stageDir, { recursive: true });
  const skip = new Set(['docs', 'test', 'pick', '_parity-ep3', 'fonts', 'vendor', 'qc-v3']);
  for (const name of fs.readdirSync(engineDir)) {
    if (skip.has(name)) continue;
    const src = path.join(engineDir, name);
    const dest = path.join(stageDir, name);
    const stat = fs.statSync(src);
    if (stat.isFile()) fs.copyFileSync(src, dest);
    else if (stat.isDirectory()) _copyDir(src, dest);
  }
}

function _copyDir(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const name of fs.readdirSync(src)) {
    const s = path.join(src, name);
    const d = path.join(dest, name);
    const stat = fs.statSync(s);
    if (stat.isFile()) fs.copyFileSync(s, d);
    else if (stat.isDirectory()) _copyDir(s, d);
  }
}

/**
 * Run the riso.stills job.
 * @param {{ stepId: string }} payload
 * @param {{ db, getSettings, log? }} ctx
 * @param {{ _fakeCapture?, _reelsRoot? }} opts  — test hooks
 */
export async function risoStillsJob(payload, ctx, opts = {}) {
  const { stepId } = payload;
  const { db, getSettings, log = () => {} } = ctx;

  // 1. Flag guard
  const settings = getSettings();
  if (!settings.risoReels?.enabled) {
    throw new AppError('riso_disabled', 'Turn on Riso reels in Settings first.', { status: 409 });
  }

  // 2. Load step
  const step = getStepById(db, stepId);
  if (!step) throw new AppError('riso_step_not_found', `Step not found: ${stepId}`, { status: 404 });
  if (step.kind !== 'stills') throw new AppError('riso_wrong_kind', `Expected stills step, got ${step.kind}`);

  // 3. Load episode
  const episode = db.get('SELECT * FROM riso_episodes WHERE id = ?', step.episode_id);
  if (!episode) throw new AppError('riso_episode_not_found', `Episode not found: ${step.episode_id}`, { status: 404 });

  // 4. Find the parent timeline step
  const tlStep = step.parent_id ? getStepById(db, step.parent_id) : getLiveStep(db, episode.id, 'timeline');
  if (!tlStep) throw new AppError('riso_no_timeline', 'No timeline step for this episode');
  const tlResult = tlStep.result_json ? JSON.parse(tlStep.result_json) : {};
  const voiceDir = tlResult.voiceDir ?? 'vo_v1';

  // 5. Find active engine pack
  const activePack = getActivePack(paths.data);
  if (!activePack && !opts._fakeCapture) {
    throw new AppError('riso_no_engine', 'No active engine pack.');
  }
  const engineSha = activePack?.sha12 ?? step.engine_sha ?? 'fake';
  const engineDir = activePack ? path.join(paths.data, 'riso-engine', activePack.sha12) : null;

  // 6. Resolve reel folder
  const { reelsProjectsRoot } = await import('../web/reels-paths.js');
  const reelsRoot = opts._reelsRoot ?? reelsProjectsRoot();
  const reel = path.join(reelsRoot, episode.reel_rel);
  if (!fs.existsSync(reel)) {
    throw new AppError('riso_reel_missing', `Reel folder not found: ${stripAbsPaths(reel)}`);
  }

  // 7. Output dir: reels/<reel>/app/stills/<stepId>/
  const appStillsDir = path.join(reel, 'app', 'stills', stepId);
  fs.mkdirSync(appStillsDir, { recursive: true });

  // 8. Scratch dir for the snapshot
  const tools = localTools();
  const scratchBase = tools.risoScratchDir || path.join(paths.data, 'tmp', 'riso');
  const scratchDir = path.join(scratchBase, episode.id, stepId);
  if (fs.existsSync(scratchDir)) fs.rmSync(scratchDir, { recursive: true, force: true });
  fs.mkdirSync(scratchDir, { recursive: true });

  let captureResult;
  try {
    if (opts._fakeCapture) {
      captureResult = await opts._fakeCapture({ reel, voiceDir, engineSha, appStillsDir });
    } else {
      // Build a snapshot with the timeline.json written in by the timeline step
      const snapDir = path.join(scratchDir, 'snap');
      fs.mkdirSync(snapDir, { recursive: true });
      await snapshotEpisode(reel, snapDir, { acceptedVoiceDir: voiceDir });
      const stageDir = path.join(snapDir, 'stage');
      _overlayEngineFiles(engineDir, stageDir);
      // Copy in the timeline.json + mouth.json from the app output
      const appTl = path.join(reel, 'app', 'timeline', 'timeline.json');
      if (fs.existsSync(appTl)) fs.copyFileSync(appTl, path.join(stageDir, 'timeline.json'));
      const appMouth = path.join(reel, 'app', 'timeline', 'mouth.json');
      if (fs.existsSync(appMouth)) fs.copyFileSync(appMouth, path.join(stageDir, 'mouth.json'));

      captureResult = await captureStills({
        stageDir,
        appStillsDir,
        reelDir: reel,
        engineDir,
        lemoLibDir: tools.risoLibDir,
        stepId,
        log,
      });
    }

    // Compute the stage tree sha for stale-sheet detection (from the real reel/stage dir)
    const treeSha = captureResult.stageTreeSha ?? stageTreeSha(path.join(reel, 'stage'));

    updateStep(db, stepId, {
      status: 'done',
      resultJson: {
        sheetRel: captureResult.sheetRel ?? null,
        count: captureResult.count,
        stageTreeSha: treeSha,
        engineSha,
        voiceDir,
      },
    });

    log(`stills done: ${captureResult.count} stills`);
    return captureResult;
  } catch (err) {
    updateStep(db, stepId, { status: 'failed', error: err.message?.slice(0, 500) });
    throw err;
  } finally {
    try { fs.rmSync(scratchDir, { recursive: true, force: true, maxRetries: 5 }); } catch { /* ok */ }
  }
}
