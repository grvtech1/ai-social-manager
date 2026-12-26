// riso.pick job: run pick.py to pick takes by heard text, then mark the step done.
// allowed: ".overrides" here are riso take choices (unit -> seed), not the QC override column (privacy grep in qc-override.test.js).
// Payload: { stepId, overrides? }
// Parent: an accepted voice step (kind='voice').
// Rule 3: output goes to reels/<reel>/voice/vo_v<N>/ (N = 1 + highest existing);
//         written to a temp sibling first, then renamed — a failed pick leaves no vo_vN.
// Rule 3: runDirs = voice-data/<voice step result.runDir> (single run from voice step).
// Rule 3: override-patched pick.json is written to the job scratch folder, never beside pick.json.
// MISSING must-hear lines are recorded in the result (step status is still 'done');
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
import { renameHeld } from '../core/rename-held.js';
import { stripAbsPaths } from '../core/strip-paths.js';
import { sha256File } from '../core/util.js';

/**
 * Run the riso.pick job.
 * @param {{ stepId: string, overrides?: Record<string,number> }} payload
 * @param {{ db, getSettings, log? }} ctx
 * @param {{ _fakePicker?, _reelsRoot? }} opts  — test hooks
 */
export async function risoPickJob(payload, ctx, opts = {}) {
  const { stepId } = payload;
  const overrides = payload.overrides ?? {};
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

  // 8. Rule 3: compute next N and paths (temp-then-rename)
  const voiceSubdir = path.join(reel, 'voice');
  const N = _nextVoiceN(voiceSubdir);
  const nextVoiceDir = `vo_v${N}`;
  const tag = `v${N}`;
  const finalDir = path.join(voiceSubdir, nextVoiceDir);
  const tmpPickDir = path.join(voiceSubdir, `.vo_v${N}.tmp-${stepId}`);

  const tools = localTools();
  let pickResult;

  try {
    if (opts._fakePicker) {
      pickResult = await opts._fakePicker({ reel, outDir: tmpPickDir, tag, engineSha });
    } else {
      if (!runDir) {
        throw new AppError('riso_no_rundir', 'Voice step has no runDir. Register local takes first.');
      }
      const workDir = tools.risoWorkDir || '';
      if (!workDir) throw new AppError('riso_no_workdir', 'The Riso work folder is not set in local tools.');
      // pick.py reads the takes of the run named in its config, under --voice-data; runPicker writes a config of its
      // own with this voice step's run (pick.py has no --runs option).
      const voiceDataDir = path.join(workDir, 'voice-data');

      // Rule 3: override patch file goes to scratch, not beside pick.json
      const scratchBase = tools.risoScratchDir || path.join(paths.data, 'tmp', 'riso');
      const scratchDir = path.join(scratchBase, episode.id, stepId);
      fs.mkdirSync(scratchDir, { recursive: true });

      pickResult = await runPicker({
        pythonExe: tools.pythonExe,
        engineDir,
        pickCfgPath,
        runName: runDir,
        voiceDataDir,
        outDir: tmpPickDir,
        tag,
        overrides,
        scratchDir,
        risoWorkDir: workDir,
        log,
      });
    }

    // Rule 3: rename temp → final (atomic-ish)
    renameHeld(tmpPickDir, finalDir);

    // 9. Compute file SHAs for the result
    const picksFile = path.join(finalDir, `picks_${tag}.json`);
    const voFile = path.join(finalDir, 'vo.wav');
    const picksSha = fs.existsSync(picksFile) ? await sha256File(picksFile) : null;
    const voSha = fs.existsSync(voFile) ? await sha256File(voFile) : null;

    // 10. Scan for MISSING must-hear lines
    let missing = pickResult.missing ?? [];
    if (!opts._fakePicker && picksFile && fs.existsSync(picksFile)) {
      const asrDirPath = runDir ? (tools.risoWorkDir ? path.join(tools.risoWorkDir, 'voice-data', runDir) : null) : null;
      if (asrDirPath) {
        const takesData = readTakes(asrDirPath);
        if (takesData.ok) {
          const pickCfg = JSON.parse(fs.readFileSync(pickCfgPath, 'utf8'));
          missing = _findMissing(takesData.units, picksFile, pickCfg.must ?? {});
        }
      }
    }

    // 11. Count lines
    let totalLines = typeof pickResult.totalLines === 'number' ? pickResult.totalLines : 0;
    if (totalLines === 0 && picksFile && fs.existsSync(picksFile)) {
      try {
        const picks = JSON.parse(fs.readFileSync(picksFile, 'utf8'));
        totalLines = (picks.picks ?? []).length;
      } catch { /* ok */ }
    }

    updateStep(db, stepId, {
      status: 'done',
      resultJson: {
        voiceDir: nextVoiceDir,
        picksFile: picksFile ? path.relative(reel, picksFile).replace(/\\/g, '/') : null,
        picksSha,
        voSha,
        missing,
        totalLines,
        engineSha,
      },
    });

    log(`pick done: ${totalLines} lines, ${missing.length} missing, voiceDir=${nextVoiceDir}`);
    return pickResult;
  } catch (err) {
    // Clean up temp dir if picker wrote to it but rename hasn't happened yet
    try { fs.rmSync(tmpPickDir, { recursive: true, force: true }); } catch { /* ok */ }
    updateStep(db, stepId, { status: 'failed', error: stripAbsPaths(String(err.message ?? '')).slice(0, 500) });
    throw err;
  }
}

/** Returns the next free voice directory number: 1 + highest existing vo_v<N>. */
function _nextVoiceN(voiceSubdir) {
  let maxN = 0;
  try {
    for (const name of fs.readdirSync(voiceSubdir)) {
      const m = /^vo_v(\d+)$/.exec(name);
      if (m) {
        const n = parseInt(m[1], 10);
        if (n > maxN) maxN = n;
      }
    }
  } catch { /* voice dir may not exist yet; start at 1 */ }
  return maxN + 1;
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
