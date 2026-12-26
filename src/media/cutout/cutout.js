// Him, cut out of the frames one effect uses, with the empty wall known (Background Matting V2, worker.mjs), and checked: a
// cut-out that is not clean is not used. Kept on this computer by everything that shapes it, so a second render has it.
import { jobSignal } from '../../core/job-context.js';
import { sha256File } from '../../core/util.js';
import { LOW_MEMORY } from '../footage-render.js';
import { memoryFree } from '../memory.js';
import { judge, LEAST_KNOWN, UNKNOWN_WALL } from './check.js';
import { keptFor } from './keep.js';
import { MATTING, mattingModel } from './model.js';
import { runWorker } from './process.js';
import { unpack } from './store.js';
import path from 'node:path';

export const CUTOUT_VERSION = 'cutout-v1'; // raise it when the same frames would be cut out in another way
const SIZE = Object.freeze({ width: 1080, height: 1920 }); // the model reads this size and no other
const NEED_MB = 2500; // the worker's highest point plus a reserve for what else is open
const PICTURE_MS = 60_000; // the longest one picture may take, on a laptop that is busy with other things
const START_MS = 5 * 60_000;

/**
 * `source`: the finished picture of him, `frames`: { first, count } of it. `wall`: the empty wall as that picture shows it,
 * { file: a video, known: a video or null, wallKnown, zoomedAt: its frame with the punch-in, zooms: [{ startFrame, frames }] }.
 * Returns { at(n): his cut-out in frame n (0 to 255, one byte a pixel), wall: RGBA, moved and lit as the first frame, width,
 * height, rows: the check's numbers, again: it was kept } or { failed: a sentence, lowMemory? }. Throws only on a cancel or
 * when the worker breaks. The last options are for tests.
 */
export async function cutOutFrames({ source, frames, wall, signal = jobSignal(), log = () => {}, root, nets, model = mattingModel, size = SIZE, freeMb, memoryWaitMs, memoryPollMs }) {
  const { first, count } = frames;
  if (!wall.file || wall.wallKnown < LEAST_KNOWN) return { failed: UNKNOWN_WALL };
  const matting = await model({ signal });
  if (matting.failed) return matting;
  const hashes = await Promise.all([source, wall.file, wall.known].map((file) => (file ? sha256File(file) : null)));
  const zooms = wall.zooms.filter((z) => z.startFrame < first + count && first < z.startFrame + z.frames);
  const key = { what: CUTOUT_VERSION, model: MATTING.sha256, hashes, first, count, zoomedAt: wall.zoomedAt, zooms };
  const make = async (out) => {
    if (!(await memoryFree(NEED_MB, { freeMb, waitMs: memoryWaitMs, pollMs: memoryPollMs, signal }))) throw Object.assign(new Error('memory stayed low'), { outOfMemory: true });
    const onProgress = ({ pictures, of }) => { if (pictures % 15 === 0) log(`cut-out: ${pictures} of ${of} pictures`); };
    const { at, wallAt, rows, seconds, peakMb } = await runWorker({ task: 'cut', source, first, count, wall: { ...wall, zooms }, matting: matting.file, ...size, out, nets }, { signal, timeoutMs: START_MS + count * PICTURE_MS, onProgress });
    log(`cut-out: ${count} picture(s) in ${Math.round(seconds)}s (${(seconds / count).toFixed(1)}s each, ${peakMb} MB)`);
    return { at, wallAt, rows };
  };
  let kept;
  try {
    kept = await keptFor(key, make, { root });
  } catch (error) {
    if (signal?.aborted || !error.outOfMemory) throw error;
    log(`cut-out: ${error.message}`, null, 'warn');
    return { failed: LOW_MEMORY, lowMemory: true };
  }
  const { dir, facts, again } = kept;
  const verdict = judge(facts.rows);
  if (!verdict.ok) {
    log(`cut-out refused: ${Object.entries(verdict.over).map(([name, n]) => `${name} in ${n}`).join(', ')} of ${count} picture(s)`, null, 'warn');
    return { failed: verdict.reason, rows: facts.rows, again };
  }
  return { at: (n) => (n >= first && n < first + count ? unpack(path.join(dir, 'him.bin'), facts.at, n - first) : null), wall: unpack(path.join(dir, 'wall.bin'), facts.wallAt, 0), ...size, rows: facts.rows, again };
}
