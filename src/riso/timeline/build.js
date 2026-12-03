// Phase 4: Run the timeline build sequence inside a fresh episode snapshot.
// Steps (matching build.sh):
//   1. Snapshot the episode inputs (snapshot.js).
//   2. node <engineDir>/build-timeline.mjs <voiceDir> (RISO_WORK/RISO_RIG_DIR/RISO_MOUTH_MODULE from env).
//   3. python <engineDir>/score.py <tl> <events> <mix.wav> [vo.wav] via risoPythonExe.
//   4. node <lemoLib>/core/render/readcheck.mjs <stageDir> --size 1080x1920.
// Outputs: timeline.json + mouth.json written into the snapshot stage dir.
// Returns: { timelineJson, readcheck, engineSha, voiceDir }.
// Security: all paths are absolute and resolved; never shell: true; timeout enforced.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs';
import path from 'node:path';
import { snapshotEpisode } from '../engine/snapshot.js';
import { parseReadcheck } from './readcheck-parse.js';
import { stripAbsPaths } from '../../core/strip-paths.js';
const execFileAsync = promisify(execFile);
/** Millisecond timeouts per step. */
const STEP_TIMEOUT = {
  buildTimeline: 90_000,
  score: 60_000,
  readcheck: 60_000,
};
/** Cap on output we capture (prevents memory blow-up from rogue scripts). */
const MAX_OUTPUT = 256 * 1024; // 256 KB
/**
 * Run build-timeline + score + readcheck in a snapshot folder.
 *
 * @param {object} opts
 * @param {string} opts.reelDir        - absolute path to the reel folder
 * @param {string} opts.scratchDir     - absolute path to the per-step scratch folder (created fresh)
 * @param {string} opts.engineDir      - absolute path to the active engine pack folder
 * @param {string} opts.engineSha      - sha12 of the active engine pack (stored in result)
 * @param {string} opts.voiceDir       - basename of the accepted voice dir (e.g. 'vo_v1')
 * @param {string} opts.risoWorkDir    - work folder (AI-PopUp-work root; for RISO_WORK)
 * @param {string} opts.risoRigDir     - rig art dir (AI-PopUp-work/presenter/rig/muse)
 * @param {string} opts.risoMouthModule - mouth builder (AI-PopUp-work/reels/_stage/presenter/mouth-from-voice.mjs)
 * @param {string} opts.risoPythonExe  - Python in the lemo .venv (for score.py)
 * @param {string} opts.lemoLibDir     - lemo lib dir (for readcheck.mjs and events.mjs)
 * @param {function} [opts.log]        - optional log function
 * @returns {Promise<{ timelineJson, readcheck, engineSha, voiceDir }>}
 */
export async function buildTimeline(opts) {
  const {
    reelDir, scratchDir, engineDir, engineSha, voiceDir,
    risoWorkDir, risoRigDir, risoMouthModule, risoPythonExe, lemoLibDir,
    log = () => {},
  } = opts;
  // snapDir must NOT exist — snapshotEpisode (M3) creates it itself.
  // scratchDir may exist (for outDir); snapDir is a fresh sub-path of it.
  const snapDir = path.join(scratchDir, 'snap');
  if (fs.existsSync(snapDir)) {
    throw new Error(`Snapshot destination already exists: ${stripAbsPaths(snapDir)}`);
  }
  try {
    // 1. Snapshot episode inputs — snapshotEpisode creates snapDir fresh (M3)
    log('snapshotting episode inputs...');
    await snapshotEpisode(reelDir, snapDir, { acceptedVoiceDir: voiceDir });
    // 2. Overlay engine pack files into the snapshot stage dir
    const stageDir = path.join(snapDir, 'stage');
    _overlayEngineFiles(engineDir, stageDir);
    // 3. Run build-timeline.mjs
    const tl = path.join(engineDir, 'build-timeline.mjs');
    const voiceDirAbs = path.join(snapDir, 'voice', voiceDir);
    log(`running build-timeline.mjs (voice: ${voiceDir})...`);
    const { stdout: tlOut } = await execFileAsync(
      process.execPath,
      [tl, voiceDirAbs],
      {
        cwd: stageDir,
        env: {
          ...process.env,
          RISO_WORK: risoWorkDir,
          RISO_RIG_DIR: risoRigDir,
          RISO_MOUTH_MODULE: risoMouthModule,
        },
        timeout: STEP_TIMEOUT.buildTimeline,
        windowsHide: true,
        maxBuffer: MAX_OUTPUT,
      },
    );
    log('build-timeline done: ' + stripAbsPaths(tlOut.slice(0, 200)));
    // 4. Run events.mjs to get events.json (needed by score.py)
    const outDir = path.join(scratchDir, 'out');
    fs.mkdirSync(outDir, { recursive: true });
    const eventsScript = path.join(lemoLibDir, 'core', 'render', 'events.mjs');
    const eventsOut = path.join(outDir, 'events.json');
    log('running events.mjs...');
    await execFileAsync(
      process.execPath,
      [eventsScript, stageDir, '--size', '1080x1920', '--out', eventsOut],
      {
        cwd: lemoLibDir,
        timeout: STEP_TIMEOUT.score,
        windowsHide: true,
        maxBuffer: MAX_OUTPUT,
      },
    );
    // 5. Run score.py via risoPythonExe
    const scoreScript = path.join(engineDir, 'score.py');
    const tlJson = path.join(stageDir, 'timeline.json');
    const mixWav = path.join(outDir, 'mix.wav');
    const voWav = path.join(snapDir, 'voice', voiceDir, 'vo.wav');
    log('running score.py...');
    await execFileAsync(
      risoPythonExe,
      ['-I', '-X', 'utf8', scoreScript, tlJson, eventsOut, mixWav, voWav],
      {
        env: { ...process.env, LIB: lemoLibDir },
        timeout: STEP_TIMEOUT.score,
        windowsHide: true,
        maxBuffer: MAX_OUTPUT,
      },
    );
    log('score.py done');
    // 6. Run readcheck.mjs
    const readcheckScript = path.join(lemoLibDir, 'core', 'render', 'readcheck.mjs');
    log('running readcheck.mjs...');
    let rcExitCode = 0;
    let rcStdout = '';
    try {
      const { stdout } = await execFileAsync(
        process.execPath,
        [readcheckScript, stageDir, '--size', '1080x1920'],
        {
          cwd: lemoLibDir,
          timeout: STEP_TIMEOUT.readcheck,
          windowsHide: true,
          maxBuffer: MAX_OUTPUT,
        },
      );
      rcStdout = stdout;
    } catch (err) {
      rcExitCode = typeof err.code === 'number' ? err.code : 1;
      rcStdout = err.stdout ?? '';
    }
    const readcheck = parseReadcheck(rcStdout, rcExitCode);
    log(`readcheck: ${readcheck.ok ? 'all OK' : 'PROBLEMS'} (${readcheck.total} lines)`);
    // 7. Read the written timeline.json
    const timelineJson = JSON.parse(fs.readFileSync(tlJson, 'utf8'));
    return Object.freeze({ timelineJson: Object.freeze(timelineJson), readcheck, engineSha, voiceDir });
  } finally {
    // Always remove the snapshot — it was only needed for the build
    try { fs.rmSync(snapDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* log silently */ }
  }
}
/**
 * Copy engine-pack files into the snapshot stage dir so the build script can find them.
 * Only copies files that belong in the stage dir (excludes docs, test, pick, etc.).
 */
function _overlayEngineFiles(engineDir, stageDir) {
  fs.mkdirSync(stageDir, { recursive: true });
  for (const name of fs.readdirSync(engineDir)) {
    // Skip subdirs that are NOT part of the stage (docs, test, pick, etc.)
    const skip = new Set(['docs', 'test', 'pick', '_parity-ep3', 'fonts', 'vendor', 'qc-v3']);
    if (skip.has(name)) continue;
    const src = path.join(engineDir, name);
    const dest = path.join(stageDir, name);
    const stat = fs.statSync(src);
    if (stat.isFile()) {
      fs.copyFileSync(src, dest);
    } else if (stat.isDirectory()) {
      _copyDir(src, dest);
    }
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
