// riso.pick job: run pick.py to pick takes by heard text, then mark the step done.
// Payload: { stepId }
// Parent: an accepted voice step (kind='voice').
// On completion, publishes picks_vN.json + vo.wav to reels/<reel>/app/voice/<tag>/.
// MISSING must-hear lines are recorded in the result (the step status is still 'done');
// the route / UI uses the missing list to block "Use this narration" until they are resolved.
import fs from 'node:fs';
import path from 'node:path';

import { getStepById, updateStep, getLiveStep } from '../riso/steps-store.js';
import { getActivePack } from '../riso/engine/pack.js';
import { runPicker } from '../riso/pick/run-picker.js';
import { readTakes } from '../riso/pick/takes-read.js';
import { localTools } from '../core/local-tools.js';
import { paths } from '../config.js';
import { AppError } from '../core/errors.js';
import { stripAbsPaths } from '../core/strip-paths.js';

/**
 * Run the riso.pick job.
 * @param {{ stepId: string }} payload
 * @param {{ db, getSettings, log? }} ctx
 * @param {{ _fakePicker?, _reelsRoot? }} opts  — test hooks
 */
export async function risoPickJob(payload, ctx, opts = {}) {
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
  if (step.kind !== 'pick') throw new AppError('riso_wrong_kind', `Expected pick step, got ${step.kind}`);

  // 3. Load episode
  const episode = db.get('SELECT * FROM riso_episodes WHERE id = ?', step.episode_id);
  if (!episode) throw new AppError('riso_episode_not_found', `Episode not found`, { status: 404 });

  // 4. Find the accepted voice step (parent)
  const voiceStep = step.parent_id ? getStepById(db, step.parent_id) : getLiveStep(db, episode.id, 'voice');
  if (!voiceStep) throw new AppError('riso_no_voice', 'No accepted voice step for this episode');
  const voiceResult = voiceStep.result_json ? JSON.parse(voiceStep.result_json) : {};
  const voiceDir = voiceResult.voiceDir ?? 'vo_v1';
  const runDir = voiceResult.runDir ?? null;

  // 5. Find active engine pack
  const activePack = getActivePack(paths.data);
  if (!activePack && !opts._fakePicker) {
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

  // 7. Resolve pick.json
  const pickCfgPath = path.join(reel, 'voice', 'pick.json');
  if (!fs.existsSync(pickCfgPath)) {
    throw new AppError('riso_pick_config_missing', 'voice/pick.json not found in reel folder');
  }

  // 8. Resolve run dirs (voice-data/<run> for each run in pick.json)
  const tools = localTools();
  let pickResult;

  try {
    if (opts._fakePicker) {
      pickResult = await opts._fakePicker({ reel, voiceDir, engineSha });
    } else {
      const pickCfg = JSON.parse(fs.readFileSync(pickCfgPath, 'utf8'));
      const workDir = tools.risoWorkDir || '';
      const voiceDataBase = workDir ? path.join(workDir, 'voice-data') : path.join(reel, '..', '..', 'voice-data');
      const runs = (pickCfg.parts ?? [{ run: pickCfg.run }]).map((p) => path.join(voiceDataBase, p.run));
      const unitsFile = path.join(reel, 'voice', 'job-inputs', 'units_v1.json');
      const outDir = path.join(reel, 'app', 'voice', `vo_${voiceDir.replace('vo_', '')}`);

      pickResult = await runPicker({
        pythonExe: tools.pythonExe,
        engineDir,
        pickCfgPath,
        runDirs: runs,
        unitsFile,
        outDir,
        tag: 'v1',
        risoWorkDir: workDir,
        log,
      });
    }

    // 9. Scan for MISSING must-hear lines
    let missing = [];
    if (!opts._fakePicker && pickResult.picksFile && fs.existsSync(pickResult.picksFile)) {
      const asrDir = runDir ? path.join(tools.risoWorkDir ?? '', 'voice-data', runDir) : null;
      if (asrDir) {
        const takesData = readTakes(asrDir);
        if (takesData.ok) {
          // Load must rules from pick.json to find any missing lines
          const pickCfg = JSON.parse(fs.readFileSync(pickCfgPath, 'utf8'));
          missing = _findMissing(takesData.units, pickResult.picksFile, pickCfg.must ?? {});
        }
      }
    }
    missing = pickResult.missing ?? missing;

    // 10. Count lines from picks file (or from the result when the picker already counted)
    let totalLines = typeof pickResult.totalLines === 'number' ? pickResult.totalLines : 0;
    if (totalLines === 0 && pickResult.picksFile && fs.existsSync(pickResult.picksFile)) {
      try {
        const picks = JSON.parse(fs.readFileSync(pickResult.picksFile, 'utf8'));
        totalLines = (picks.picks ?? []).length;
      } catch { /* ok */ }
    }

    updateStep(db, stepId, {
      status: 'done',
      resultJson: {
        voiceDir,
        picksFile: pickResult.picksFile ? path.relative(reel, pickResult.picksFile).replace(/\\/g, '/') : null,
        missing,
        totalLines,
        engineSha,
      },
    });

    log(`pick done: ${totalLines} lines, ${missing.length} missing`);
    return pickResult;
  } catch (err) {
    updateStep(db, stepId, { status: 'failed', error: err.message?.slice(0, 500) });
    throw err;
  }
}

/** Find units where the picked take doesn't satisfy a must-hear regex. */
function _findMissing(units, picksFile, mustCfg) {
  const missing = [];
  let picks = {};
  try {
    const p = JSON.parse(fs.readFileSync(picksFile, 'utf8'));
    for (const item of (p.picks ?? [])) { if (item.id) picks[item.id] = item.seed; }
  } catch { return missing; }

  for (const [unitId, regexStrs] of Object.entries(mustCfg)) {
    if (!Array.isArray(regexStrs) || !regexStrs.length) continue;
    const unit = units[unitId];
    if (!unit) continue;
    const pickedSeed = picks[unitId] ?? unit.best_seed;
    const take = unit.takes.find((t) => t.seed === pickedSeed);
    if (!take) { missing.push(unitId); continue; }
    for (const pattern of regexStrs) {
      try {
        if (!new RegExp(pattern).test(take.heard ?? '')) { missing.push(unitId); break; }
      } catch { /* invalid regex: skip */ }
    }
  }
  return missing;
}
