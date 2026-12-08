// Phase 4: Run the timeline build sequence inside a fresh episode snapshot.
// Steps (matching build.sh; the engine files come from the pack via sync.mjs --pack):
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
import { soundEnv } from './sound-env.js';
import { stripAbsPaths } from '../../core/strip-paths.js';
import { baseChildEnv } from '../render/run-render.js';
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
 * @param {function} [opts.onTimeline] - async (stageDir): runs once the timing is in the stage, before the sounds are made from it
 * @param {function} [opts.log]        - optional log function
 * @returns {Promise<{ timelineJson, mouthText, readcheck, engineSha, voiceDir }>}
 */
/**
 * Make a fresh episode snapshot and copy the engine files into its stage with the pack's own sync.mjs, as build.sh
 * does (same file list, same headers; ENGINE.json records the pack). Shared by the timeline and stills jobs.
 * snapDir must not exist yet (snapshotEpisode creates it). Returns the snapshot's stage folder.
 */
export async function prepareStage({ reelDir, snapDir, engineDir, engineSha, voiceDir }) {
  if (!/^[0-9a-f]{12}$/.test(String(engineSha))) throw new Error('The engine pack id is not valid.');
  // snapshotEpisode creates snapDir itself and refuses an existing one, but not its parent folders.
  fs.mkdirSync(path.dirname(snapDir), { recursive: true });
  await snapshotEpisode(reelDir, snapDir, { acceptedVoiceDir: voiceDir });
  const stageDir = path.join(snapDir, 'stage');
  await execFileAsync(process.execPath, [path.join(engineDir, 'sync.mjs'), stageDir, '--pack', engineSha], {
    cwd: stageDir, env: baseChildEnv(), timeout: STEP_TIMEOUT.buildTimeline, windowsHide: true, maxBuffer: MAX_OUTPUT,
  });
  return stageDir;
}

export async function buildTimeline(opts) {
  const {
    reelDir, scratchDir, engineDir, engineSha, voiceDir,
    risoWorkDir, risoRigDir, risoMouthModule, risoPythonExe, lemoLibDir, onTimeline,
    log = () => {},
  } = opts;
  // snapDir must NOT exist — snapshotEpisode (M3) creates it itself.
  // scratchDir may exist (for outDir); snapDir is a fresh sub-path of it.
  const snapDir = path.join(scratchDir, 'snap');
  if (fs.existsSync(snapDir)) {
    throw new Error(`Snapshot destination already exists: ${stripAbsPaths(snapDir)}`);
  }
  try {
    // 1-2. Snapshot + engine files (sync.mjs --pack). The episode's scripts then run from the stage, so
    //      build-timeline.mjs finds the episode's timeline-config.mjs / episode.js next to it.
    log('snapshotting episode inputs...');
    const stageDir = await prepareStage({ reelDir, snapDir, engineDir, engineSha, voiceDir });
    // 3. Run build-timeline.mjs (the stage copy)
    const tl = path.join(stageDir, 'build-timeline.mjs');
    const voiceDirAbs = path.join(snapDir, 'voice', voiceDir);
    log(`running build-timeline.mjs (voice: ${voiceDir})...`);
    const { stdout: tlOut } = await execFileAsync(
      process.execPath,
      [tl, voiceDirAbs],
      {
        cwd: stageDir,
        env: {
          ...baseChildEnv(),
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
    await onTimeline?.(stageDir);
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
        env: { ...baseChildEnv(), LIB: lemoLibDir },
        timeout: STEP_TIMEOUT.score,
        windowsHide: true,
        maxBuffer: MAX_OUTPUT,
      },
    );
    // 5. Run score.py via risoPythonExe
    const scoreScript = path.join(stageDir, 'score.py');
    const tlJson = path.join(stageDir, 'timeline.json');
    const mixWav = path.join(outDir, 'mix.wav');
    const voWav = path.join(snapDir, 'voice', voiceDir, 'vo.wav');
    log('running score.py...');
    await execFileAsync(
      risoPythonExe,
      // -E (ignore PYTHON* env vars) but not -I or -s: score.py imports sfx_lib.py from its own folder, and the lemo venv
      // finds scipy in the user site (as build.sh runs it).
      ['-E', '-B', '-X', 'utf8', scoreScript, tlJson, eventsOut, mixWav, voWav],
      {
        env: { ...baseChildEnv(), LIB: lemoLibDir, ...soundEnv(stageDir) },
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
          env: { ...baseChildEnv(), LIB: lemoLibDir },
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
    // The mouth track is built beside it from the voice; the stills (and the render) need both.
    const mouthFile = path.join(stageDir, 'mouth.json');
    const mouthText = fs.existsSync(mouthFile) ? fs.readFileSync(mouthFile, 'utf8') : null; // kept byte for byte
    return Object.freeze({ timelineJson: Object.freeze(timelineJson), mouthText, readcheck, engineSha, voiceDir });
  } finally {
    // Always remove the snapshot — it was only needed for the build
    try { fs.rmSync(snapDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* log silently */ }
  }
}
