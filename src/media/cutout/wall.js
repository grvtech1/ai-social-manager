// The empty wall of a take: looked for once per take in its own pictures (wall-find.js) and kept by the take's sha256.
import path from 'node:path';
import { assertJobActive, jobSignal } from '../../core/job-context.js';
import { sha256File } from '../../core/util.js';
import { JOIN, takeFacts, takePicture } from '../assemble.js';
import { durationOf } from '../ffmpeg.js';
import { memoryFree } from '../memory.js';
import { keptFor } from './keep.js';
import { runWorker } from './process.js';

export const WALL_VERSION = 'wall-v1'; // raise it when wall-find.js would find another wall
const NEED_MB = 1500;
const TIMEOUT_MS = 15 * 60_000;

/**
 * `file`: a take as recorded. Returns { file: the wall as a video of one picture in the app's size, known: the same for what of
 * it was really seen (null: all), wallKnown: percent right beside him, from }, or { lowMemory: true }.
 */
export async function wallOfTake({ file, hash = null, signal = jobSignal(), log = () => {}, root, nets, freeMb, memoryWaitMs, memoryPollMs }) {
  const key = { what: WALL_VERSION, take: hash ?? await sha256File(file) };
  const make = async (out) => {
    if (!(await memoryFree(NEED_MB, { freeMb, waitMs: memoryWaitMs, pollMs: memoryPollMs, signal }))) throw Object.assign(new Error('memory stayed low'), { outOfMemory: true });
    const began = Date.now();
    const [facts, seconds] = [await takeFacts([file]), await durationOf(file)];
    const made = await runWorker({ task: 'wall', take: file, chain: takePicture(facts[file].hdr), seconds, width: JOIN.w, height: JOIN.h, out, nets }, { signal, timeoutMs: TIMEOUT_MS });
    log(`the wall behind you: ${made.from ? `from ${made.from}, ${made.wallKnown} percent known beside you` : 'not found'} (${Math.round((Date.now() - began) / 1000)}s)`);
    return { from: made.from, wallKnown: made.wallKnown, known: made.known ?? false };
  };
  assertJobActive();
  let kept;
  try {
    kept = await keptFor(key, make, { root });
  } catch (error) {
    if (signal?.aborted || !error.outOfMemory) throw error;
    log(`the wall behind you: ${error.message}`, null, 'warn');
    return { lowMemory: true };
  }
  const { dir, facts } = kept;
  return { file: facts.from ? path.join(dir, 'wall.mp4') : null, known: facts.known ? path.join(dir, 'known.mp4') : null, wallKnown: facts.wallKnown, from: facts.from };
}
