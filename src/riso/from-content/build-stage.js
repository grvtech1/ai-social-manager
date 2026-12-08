// The engine pack's own scripts, run on a script-made reel: an estimated timeline (no voice), the card check, and the episode built from the card.
// Always an argument list, never a shell string.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs';
import path from 'node:path';
import { AppError } from '../../core/errors.js';
import { stripAbsPaths } from '../../core/strip-paths.js';
import { baseChildEnv } from '../render/run-render.js';
import { prepareStage } from '../timeline/build.js';

const run = promisify(execFile);
const LIMITS = { timeout: 90_000, windowsHide: true, maxBuffer: 1024 * 1024 };
const WARNED = 1; // episode-from-card.mjs: 0 built, 1 built with warnings, 2 not built
const CHECK = path.join(import.meta.dirname, 'engine-check.mjs');

/** What a script said when it stopped: its error line, without a path. */
const said = (err) => {
  const lines = String(err.stderr || err.message || '').split('\n').map((l) => l.trim()).filter(Boolean);
  return stripAbsPaths(lines.find((l) => /^\w*Error:/.test(l)) ?? lines[0] ?? 'it stopped').slice(0, 300);
};

/** A fresh copy of the reel with the engine's files and an ESTIMATED timeline.json; returns its stage folder. snapDir must not exist yet. */
export async function estimateStage({ reelDir, snapDir, engineDir, engineSha, risoWorkDir, signal }) {
  const rigDir = risoWorkDir ? path.join(risoWorkDir, 'presenter', 'rig', 'muse') : '';
  if (!rigDir || !fs.existsSync(path.join(rigDir, 'muse-rig.json'))) {
    throw new AppError('riso_no_rig', 'The presenter art (presenter/rig/muse) is missing from the work folder.');
  }
  let stageDir;
  try {
    stageDir = await prepareStage({ reelDir, snapDir, engineDir, engineSha });
  } catch (err) {
    throw new AppError('riso_stage_failed', `A working copy of the reel could not be made: ${said(err)}`);
  }
  try {
    await run(process.execPath, [path.join(stageDir, 'build-timeline.mjs')], { ...LIMITS, signal, cwd: stageDir, env: { ...baseChildEnv(), RISO_WORK: risoWorkDir, RISO_RIG_DIR: rigDir } });
  } catch (err) {
    throw new AppError('riso_timeline_failed', `The timing could not be worked out: ${said(err)}`);
  }
  return stageDir;
}

/** The drawings of the pack and its verdict on a card: { kinds, refused, warned }; messages that name a scene where they can. */
export async function engineCheck({ engineDir, cardFile, timelineFile, signal }) {
  try {
    const { stdout } = await run(process.execPath, [CHECK, engineDir, ...(cardFile ? [cardFile, timelineFile] : [])], { ...LIMITS, signal, env: baseChildEnv() });
    return JSON.parse(stdout.trim().split('\n').at(-1));
  } catch (err) {
    throw new AppError('riso_engine_broken', `The Riso engine could not be read: ${said(err)}`);
  }
}

/** stage/episode.js + stage/card.v1.json from the card; { warned } = the engine built it but is not happy with everything. */
export async function writeEpisode({ engineDir, cardFile, stageDir, signal }) {
  try {
    await run(process.execPath, [path.join(engineDir, 'episode-from-card.mjs'), cardFile, path.join(stageDir, 'timeline.json'), stageDir], { ...LIMITS, signal, cwd: engineDir, env: baseChildEnv() });
    return { warned: false };
  } catch (err) {
    if (err.code === WARNED && fs.existsSync(path.join(stageDir, 'episode.js'))) return { warned: true }; // a crash exits 1 too, but writes nothing
    throw new AppError('riso_card_failed', `The reel could not be built from its pictures: ${said(err)}`);
  }
}
