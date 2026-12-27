// The empty wall of a take: looked for once per take in its own pictures (wall-find.js) and kept by the take's sha256.
import path from 'node:path';
import { assertJobActive, jobSignal } from '../../core/job-context.js';
import { sha256File } from '../../core/util.js';
import { JOIN, takeFacts, takePicture } from '../assemble.js';
import { durationOf } from '../ffmpeg.js';
import { keptFor } from './keep.js';
import { cutOutModels, FINDING } from './model.js';
import { runWorker } from './process.js';

export const WALL_VERSION = 'wall-v1'; // raise it when wall-find.js would find another wall, or takePicture gives another picture
const NEED_MB = 1500;
const TIMEOUT_MS = 15 * 60_000;

/**
 * `file`: a take as recorded. Returns { file: the wall as a video of one picture in the app's size, known: the same for what of
 * it was really seen (null: all), wallKnown: percent right beside him, from }, or { failed: a sentence, lowMemory? }.
 */
export async function wallOfTake({ file, hash = null, signal = jobSignal(), log = () => {}, models = cutOutModels, totalMs, root, nets, freeMb, memoryWaitMs, memoryPollMs }) {
  const files = await models({ signal, log });
  if (files.failed) return files;
  const key = { what: WALL_VERSION, model: FINDING.sha256, take: hash ?? await sha256File(file) };
  const make = async (out) => {
    const began = Date.now();
    const [facts, seconds] = [await takeFacts([file]), await durationOf(file)];
    const made = await runWorker({ task: 'wall', take: file, chain: takePicture(facts[file].hdr, facts[file].tone), seconds, width: JOIN.w, height: JOIN.h, finding: files.finding, out, nets }, { needMb: NEED_MB, freeMb, waitMs: memoryWaitMs, pollMs: memoryPollMs, signal, timeoutMs: TIMEOUT_MS, totalMs });
    log(`the wall behind you: ${made.from ? `from ${made.from}, ${made.wallKnown} percent known beside you` : 'not found'} (${Math.round((Date.now() - began) / 1000)}s)`);
    return { from: made.from, wallKnown: made.wallKnown, known: made.known ?? false };
  };
  assertJobActive();
  let kept;
  try {
    kept = await keptFor(key, make, { root, log });
  } catch (error) {
    if (signal?.aborted || !error.refusal) throw error;
    log(`the wall behind you: ${error.message}`, null, 'warn');
    return error.refusal;
  }
  const { dir, facts } = kept;
  return { file: facts.from ? path.join(dir, 'wall.mp4') : null, known: facts.known ? path.join(dir, 'known.mp4') : null, wallKnown: facts.wallKnown, from: facts.from };
}
