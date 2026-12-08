// Phase 4: Capture one portrait still per script line using the engine's stills.mjs,
// then build a contact sheet with ffmpeg. Outputs are written to reels/<reel>/app/stills/<stepId>/.
// Security: all paths absolute and resolved; shell:false; timeout; paths stripped from messages.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs';
import path from 'node:path';

import { buildSheet, stageTreeSha } from './sheet.js';
import { stripAbsPaths } from '../../core/strip-paths.js';
import { baseChildEnv } from '../render/run-render.js';

const execFileAsync = promisify(execFile);

const STILLS_TIMEOUT = 5 * 60_000; // 5 minutes
const MAX_OUTPUT = 256 * 1024;

/**
 * Capture one still per line and build a contact sheet.
 *
 * @param {object} opts
 * @param {string} opts.stageDir     - snapshot stage dir (has timeline.json, engine files)
 * @param {string} opts.appStillsDir - output dir for stills + sheet (reels/<reel>/app/stills/<stepId>)
 * @param {string} opts.engineDir    - active engine pack dir (has stills.mjs)
 * @param {string} opts.lemoLibDir   - lemo lib dir (LIB env for stills.mjs)
 * @param {string} opts.stepId       - used for the RISO_JOB_ID lock
 * @param {'mid'|'end'} [opts.at]   - the moment of each line: its middle, or just before it ends (everything is on screen by then)
 * @param {function} [opts.log]
 * @returns {Promise<{ sheetPath, sheetRel, count, stageTreeSha: string }>}
 */
export async function captureStills(opts) {
  const { stageDir, appStillsDir, engineDir, lemoLibDir, stepId, at = 'mid', log = () => {} } = opts;

  const stillsOut = path.join(appStillsDir, 'stills');
  fs.mkdirSync(stillsOut, { recursive: true });

  // Run stills.mjs from the engine pack
  const stillsScript = path.join(engineDir, 'stills.mjs');
  if (!fs.existsSync(stillsScript)) {
    throw new Error(`stills.mjs not found in engine pack: ${stripAbsPaths(stillsScript)}`);
  }

  log('capturing stills...');
  try {
    const { stdout } = await execFileAsync(
      process.execPath,
      [stillsScript, stageDir, stillsOut, ...(at === 'mid' ? [] : ['--at', at])],
      {
        env: {
          ...baseChildEnv(),
          LIB: lemoLibDir,
          RISO_JOB_ID: stepId,
        },
        timeout: STILLS_TIMEOUT,
        windowsHide: true,
        maxBuffer: MAX_OUTPUT,
      },
    );
    log('stills captured: ' + stripAbsPaths(stdout.slice(0, 200)));
  } catch (err) {
    // The command line says nothing useful; the script's own last lines say why it stopped.
    const said = String(err.stderr || err.stdout || err.message || 'unknown error').trim().split('\n').slice(-4).join(' | ');
    throw new Error(`stills.mjs failed: ${stripAbsPaths(said).slice(0, 400)}`);
  }

  // Build the contact sheet
  const sheetPath = path.join(appStillsDir, 'sheet.jpg');
  const { count } = await buildSheet(stillsOut, sheetPath);
  log(`sheet built: ${count} stills`);

  // Compute the stage tree sha for stale-sheet detection
  const treeSha = stageTreeSha(stageDir);

  return Object.freeze({
    sheetPath,
    sheetRel: path.relative(opts.reelDir ?? appStillsDir, sheetPath).replace(/\\/g, '/'),
    count,
    stageTreeSha: treeSha,
  });
}
