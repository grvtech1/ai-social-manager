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
import { prepareStage } from '../riso/timeline/build.js';
import { localTools } from '../core/local-tools.js';
import { paths } from '../config.js';
import { AppError } from '../core/errors.js';
import { stripAbsPaths } from '../core/strip-paths.js';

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
  const voiceDir = tlResult.voiceDir ?? null;
  if (!voiceDir) throw new AppError('riso_no_voicedir', 'Timeline result has no voice folder. Build the timeline again.');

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
      // The timing step's timeline.json + mouth.json are required: without them the stills would show the old timing
      // or a presenter with a still mouth.
      const appTl = path.join(reel, 'app', 'timeline', 'timeline.json');
      const appMouth = path.join(reel, 'app', 'timeline', 'mouth.json');
      if (!fs.existsSync(appTl) || !fs.existsSync(appMouth)) {
        throw new AppError('riso_no_timeline', 'Build the timing first: the timing files are missing.');
      }
      // A fresh snapshot (snapshotEpisode creates snapDir itself) with the engine files from the pack (sync.mjs --pack).
      const snapDir = path.join(scratchDir, 'snap');
      const stageDir = await prepareStage({ reelDir: reel, snapDir, engineDir, engineSha, voiceDir });
      fs.copyFileSync(appTl, path.join(stageDir, 'timeline.json'));
      fs.copyFileSync(appMouth, path.join(stageDir, 'mouth.json'));
      // The presenter art: the snapshot skips stage/rig (build-timeline.mjs copies it in during the timing step,
      // which ran in another snapshot), so the stills page would 404 on rig/muse-rig.json and crash. Same source as
      // the render job's RISO_RIG_DIR.
      const rigDir = tools.risoWorkDir ? path.join(tools.risoWorkDir, 'presenter', 'rig', 'muse') : '';
      if (!rigDir || !fs.existsSync(path.join(rigDir, 'muse-rig.json'))) {
        throw new AppError('riso_no_rig', 'The presenter art (presenter/rig/muse) is missing from the work folder.');
      }
      fs.cpSync(rigDir, path.join(stageDir, 'rig'), { recursive: true });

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
    updateStep(db, stepId, { status: 'failed', error: stripAbsPaths(String(err.message ?? '')).slice(0, 500) });
    throw err;
  } finally {
    try { fs.rmSync(scratchDir, { recursive: true, force: true, maxRetries: 5 }); } catch { /* ok */ }
  }
}
