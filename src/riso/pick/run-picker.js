// Phase 5: Spawn pick.py from the engine pack to pick the best takes.
// Command: <pythonExe> -I -X utf8 <engineDir>/pick/pick.py --config <pick.json> --runs <dirs> --units <file> --out <dir> --tag vN
// Security: shell:false, windowsHide, absolute .exe from local-tools only, timeout,
//           capped output, abs paths stripped from messages.
// Exports isAllowedAudioName for the audio-route allow-list.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs';
import path from 'node:path';

import { stripAbsPaths } from '../../core/strip-paths.js';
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
 * @param {string[]} opts.runDirs     - absolute paths to voice-data/<run>/ directories
 * @param {string}   opts.unitsFile   - absolute path to voice/job-inputs/units_v1.json
 * @param {string}   opts.outDir      - absolute output directory (written to reels/<reel>/voice/vo_vN/)
 * @param {string}   [opts.tag='v1']  - pick tag (e.g. 'v1', 'v2')
 * @param {Record<string,number>} [opts.overrides] - seed overrides from the owner
 * @param {string}   [opts.scratchDir] - scratch directory for override-patched pick.json (default: beside pickCfgPath)
 * @param {string}   [opts.risoWorkDir] - work folder (AI-PopUp-work root; for RISO_WORK)
 * @param {function} [opts.log]
 * @returns {Promise<{ picksFile, voDir, stdout: string }>}
 */
export async function runPicker(opts) {
  const {
    pythonExe, engineDir, pickCfgPath, runDirs, unitsFile, outDir,
    tag = 'v1', overrides = {}, scratchDir, risoWorkDir, log = () => {},
  } = opts;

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

  // Apply overrides: write a patched pick.json to scratchDir (not beside pick.json)
  let cfgPath = pickCfgPath;
  let patchedPath = null;
  if (Object.keys(overrides).length > 0) {
    const original = JSON.parse(fs.readFileSync(pickCfgPath, 'utf8'));
    const patched = applyOverrides(original, overrides);
    const patchDir = scratchDir ?? path.dirname(pickCfgPath);
    if (patchDir !== path.dirname(pickCfgPath)) fs.mkdirSync(patchDir, { recursive: true });
    patchedPath = path.join(patchDir, 'pick.overrides.json');
    fs.writeFileSync(patchedPath, JSON.stringify(patched), 'utf8');
    cfgPath = patchedPath;
  }

  fs.mkdirSync(outDir, { recursive: true });

  const args = [
    '-I', '-X', 'utf8',
    pickScript,
    '--config', cfgPath,
    '--runs', ...runDirs,
    '--units', unitsFile,
    '--out', outDir,
    '--tag', tag,
    '--no-review',
  ];

  log(`running pick.py (tag=${tag})...`);
  let stdout = '';
  try {
    const env = { ...process.env, ...(risoWorkDir ? { RISO_WORK: risoWorkDir } : {}) };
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
    // Remove the patched config if we wrote one (the scratchDir itself is cleaned by the job)
    if (patchedPath) {
      try { fs.unlinkSync(patchedPath); } catch { /* ok */ }
    }
  }

  // Find the picks file and check it exists
  const picksFile = path.join(outDir, `picks_${tag}.json`);
  if (!fs.existsSync(picksFile)) {
    throw new Error(`pick.py completed but picks_${tag}.json not found in ${stripAbsPaths(outDir)}`);
  }

  return Object.freeze({ picksFile, voDir: outDir, stdout });
}
