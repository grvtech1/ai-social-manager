// Phase 5: Spawn pick.py from the engine pack to pick the best takes.
// allowed: ".overrides" here are riso take choices (unit -> seed), not the QC override column (privacy grep in qc-override.test.js).
// Command: <pythonExe> -I -X utf8 <engineDir>/pick/pick.py --config <pick.json> --runs <dirs> --units <file> --out <dir> --tag vN
// Security: shell:false, windowsHide, absolute .exe from local-tools only, timeout,
//           capped output, abs paths stripped from messages.
// Exports isAllowedAudioName for the audio-route allow-list.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs';
import path from 'node:path';

import { stripAbsPaths } from '../../core/strip-paths.js';
import { baseChildEnv } from '../render/run-render.js';
import { applyOverrides } from './overrides.js';

const execFileAsync = promisify(execFile);

/** Allowed audio filename pattern: v_<unit>_s<seed>.wav or vo.wav. */
const AUDIO_ALLOW_RE = /^(?:vo\.wav|v_[A-Za-z0-9_]{1,40}_s\d+\.wav)$/;

/**
 * Check whether a filename is on the audio allow-list.
 * Returns true for 'vo.wav' and 'v_<unit>_s<seed>.wav' only.
 * @param {string} name
 */
export function isAllowedAudioName(name) {
  if (!name || typeof name !== 'string') return false;
  return AUDIO_ALLOW_RE.test(name);
}

const RUN_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

/**
 * A new config whose voice run is `runName` (never mutates `cfg`).
 * - one part (or none): that part's run becomes runName;
 * - several parts (a re-voiced hook joined to an older body): kept as written only when runName is one of them,
 *   because the other parts name runs chosen by hand outside the app.
 */
export function withRun(cfg, runName) {
  if (typeof runName !== 'string' || !RUN_NAME_RE.test(runName) || runName.includes('..')) {
    throw new Error('The voice run name is not valid.');
  }
  const parts = Array.isArray(cfg.parts) ? cfg.parts : null;
  if (parts && parts.length > 1) {
    if (!parts.some((p) => p?.run === runName)) {
      throw new Error('This narration joins several voice runs. Pick it outside the app for now.');
    }
    return Object.freeze({ ...cfg });
  }
  return Object.freeze({
    ...cfg,
    run: runName,
    ...(parts ? { parts: Object.freeze([Object.freeze({ ...parts[0], run: runName })]) } : {}),
  });
}

/** Millisecond timeout for the picker script. */
const PICKER_TIMEOUT = 5 * 60_000;
const MAX_OUTPUT = 512 * 1024;

/**
 * Run pick.py from the engine pack.
 *
 * @param {object} opts
 * @param {string}   opts.pythonExe   - absolute path to the picker Python (venv-mp)
 * @param {string}   opts.engineDir   - active engine pack dir (has pick/pick.py)
 * @param {string}   opts.pickCfgPath - absolute path to pick.json
 * @param {string}   opts.runName     - the voice run to pick from: a folder name directly under voiceDataDir (the voice step's runDir)
 * @param {string}   opts.voiceDataDir - absolute voice-data folder (pick.py --voice-data)
 * @param {string}   opts.outDir      - absolute output directory (written to reels/<reel>/voice/vo_vN/)
 * @param {string}   opts.scratchDir  - scratch directory for the job's own copy of pick.json (never beside pick.json)
 * @param {string}   [opts.tag='v1']  - pick tag (e.g. 'v1', 'v2')
 * @param {Record<string,number>} [opts.overrides] - seed overrides from the owner
 * @param {string}   [opts.risoWorkDir] - work folder (AI-PopUp-work root; for RISO_WORK)
 * @param {function} [opts.log]
 * @returns {Promise<{ picksFile, voDir, stdout: string }>}
 */
export async function runPicker(opts) {
  const {
    pythonExe, engineDir, pickCfgPath, runName, voiceDataDir, outDir,
    tag = 'v1', overrides = {}, scratchDir, risoWorkDir, log = () => {},
  } = opts;
  if (!scratchDir) throw new Error('runPicker needs a scratch folder.');
  if (!voiceDataDir) throw new Error('runPicker needs the voice-data folder.');

  if (!pythonExe || !fs.existsSync(pythonExe)) {
    throw new Error('Picker Python not configured. Set pythonExe in data/local-tools.json.');
  }
  const pickScript = path.join(engineDir, 'pick', 'pick.py');
  if (!fs.existsSync(pickScript)) {
    throw new Error(`pick.py not found in engine pack: ${stripAbsPaths(pickScript)}`);
  }
  if (!fs.existsSync(pickCfgPath)) {
    throw new Error(`pick.json not found: ${stripAbsPaths(pickCfgPath)}`);
  }

  // pick.py reads the run(s) from the config (it has no --runs/--units option), so the job always runs a config of its
  // own in scratch: the run is the voice step's run, plus his seed choices. pick.json itself is never written.
  const original = JSON.parse(fs.readFileSync(pickCfgPath, 'utf8'));
  const patched = applyOverrides(withRun(original, runName), overrides);
  fs.mkdirSync(scratchDir, { recursive: true });
  const patchedPath = path.join(scratchDir, 'pick.job.json');
  fs.writeFileSync(patchedPath, JSON.stringify(patched), 'utf8');
  const cfgPath = patchedPath;

  fs.mkdirSync(outDir, { recursive: true });

  const args = [
    '-I', '-X', 'utf8',
    pickScript,
    '--config', cfgPath,
    '--voice-data', voiceDataDir,
    '--out', outDir,
    '--tag', tag,
    '--no-review',
  ];

  log(`running pick.py (tag=${tag})...`);
  let stdout = '';
  try {
    const env = { ...baseChildEnv(), ...(risoWorkDir ? { RISO_WORK: risoWorkDir } : {}) };
    const result = await execFileAsync(pythonExe, args, {
      env,
      timeout: PICKER_TIMEOUT,
      windowsHide: true,
      maxBuffer: MAX_OUTPUT,
    });
    stdout = result.stdout ?? '';
    log('pick.py done: ' + stripAbsPaths(stdout.slice(0, 200)));
  } catch (err) {
    throw new Error(`pick.py failed: ${stripAbsPaths(err.message?.slice(0, 300) ?? 'unknown')}`);
  } finally {
    // Remove the job's config (the scratchDir itself is cleaned by the job)
    try { fs.unlinkSync(patchedPath); } catch { /* ok */ }
  }

  // Find the picks file and check it exists
  const picksFile = path.join(outDir, `picks_${tag}.json`);
  if (!fs.existsSync(picksFile)) {
    throw new Error(`pick.py completed but picks_${tag}.json not found in ${stripAbsPaths(outDir)}`);
  }

  return Object.freeze({ picksFile, voDir: outDir, stdout });
}
