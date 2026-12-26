// Him, cut out of the frames one effect uses, with the empty wall known (Background Matting V2, worker.mjs), and checked: a
// cut-out that is not clean is not used. Kept on this computer by everything that shapes it, so a second render has it.
import { jobSignal } from '../../core/job-context.js';
import { framesHash } from '../footage-render-frames.js';
import { judge, LEAST_KNOWN, placeOf, UNKNOWN_WALL } from './check.js';
import { keptFor } from './keep.js';
import { cutOutModels, FINDING, MATTING } from './model.js';
import { runWorker } from './process.js';
import { unpack } from './store.js';
import path from 'node:path';

export const CUTOUT_VERSION = 'cutout-v1'; // raise it when the same frames would be cut out, or measured by the check, in another way
const SIZE = Object.freeze({ width: 1080, height: 1920 }); // the model reads this size and no other
const NEED_MB = 2000; // the worker and its FFmpeg need 1.1 GB at their highest point; the rest is for what else is open
const START_MS = 5 * 60_000; // to the first picture
const PICTURE_MS = 3 * 60_000; // from one to the next: seconds, but the laptop may be busy with other things

/**
 * What the pictures a cut-out is made of are known by: the frames themselves, not their files. The same video encoded again
 * is another file, with other settings of the encoder in it.
 */
function picturesHash(source, { first, count }, wall, zooms) {
  const lead = first > 0 ? 1 : 0; // the frame before and the one after are looked at too
  const stills = [wall.file, wall.known].filter(Boolean).flatMap((file) => [0, ...(zooms.length ? [wall.zoomedAt] : [])].map((n) => [file, n]));
  return Promise.all([framesHash(source, { first: first - lead, count: lead + count + 1 }), ...stills.map(([file, n]) => framesHash(file, { first: n, count: 1 }))]);
}

/**
 * `source`: the finished picture of him, `frames`: { first, count } of it. `wall`: the empty wall as that picture shows it,
 * { file: a video, known: a video or null, wallKnown, zoomedAt: its frame with the punch-in, zooms: [{ startFrame, frames }],
 * tops: null or the soft copy above his picture, as filmed and with the punch-in (openWall) }. `box`: where the effect is, in
 * pixels of the picture; the check looks there, without one at the whole picture.
 * Returns { at(n): his cut-out in frame n (0 to 255, one byte a pixel), wall: RGBA, moved and lit as the first frame, width,
 * height, rows: the check's numbers, again: it was kept } or { failed: a sentence, lowMemory? }. Throws only on a cancel or
 * when the worker breaks. `models`: who hands in the two model files (model.js); `totalMs`: the longest it may take. The last
 * options are for tests.
 */
export async function cutOutFrames({ source, frames, wall, box = null, signal = jobSignal(), log = () => {}, models = cutOutModels, totalMs, root, nets, size = SIZE, freeMb, memoryWaitMs, memoryPollMs, startMs = START_MS, pictureMs = PICTURE_MS }) {
  const { first, count } = frames;
  if (!wall.file || wall.wallKnown < LEAST_KNOWN) return { failed: UNKNOWN_WALL };
  const files = await models({ signal, log });
  if (files.failed) return files;
  const zooms = wall.zooms.filter((z) => z.startFrame < first + count && first < z.startFrame + z.frames);
  const place = placeOf(size, box);
  const key = { what: CUTOUT_VERSION, models: [FINDING.sha256, MATTING.sha256], pictures: await picturesHash(source, frames, wall, zooms), first, count, zooms, tops: wall.tops ?? null, place };
  const make = async (out) => {
    const onProgress = ({ pictures, of }) => { if (pictures % 15 === 0) log(`cut-out: ${pictures} of ${of} pictures`); };
    const { at, wallAt, rows, seconds, peakMb } = await runWorker({ task: 'cut', source, first, count, place, wall: { ...wall, zooms }, ...files, ...size, out, nets }, {
      needMb: NEED_MB, freeMb, waitMs: memoryWaitMs, pollMs: memoryPollMs, signal, timeoutMs: startMs, stepMs: pictureMs, totalMs, onProgress,
    });
    log(`cut-out: ${count} picture(s) in ${Math.round(seconds)}s (${(seconds / count).toFixed(1)}s each, ${peakMb} MB)`);
    return { at, wallAt, rows };
  };
  let kept;
  try {
    kept = await keptFor(key, make, { root, log });
  } catch (error) {
    if (signal?.aborted || !error.refusal) throw error;
    log(`cut-out: ${error.message}`, null, 'warn');
    return error.refusal;
  }
  const { dir, facts, again } = kept;
  const verdict = judge(facts.rows);
  if (!verdict.ok) {
    log(`cut-out refused: ${Object.entries(verdict.over).map(([name, n]) => `${name} in ${n}`).join(', ')} of ${count} picture(s)`, null, 'warn');
    return { failed: verdict.reason, rows: facts.rows, again };
  }
  return { at: (n) => (n >= first && n < first + count ? unpack(path.join(dir, 'him.bin'), facts.at, n - first) : null), wall: unpack(path.join(dir, 'wall.bin'), facts.wallAt, 0), ...size, rows: facts.rows, again };
}
