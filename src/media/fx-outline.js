// His real outline in one picture of his take, for "Play it" on the Edit screen: the picture is cut out with the matte the
// app already has, on this computer, and kept, so the second time it is instant. Nothing is guessed: with no model, no
// person found or no answer in time it fails, and the screen says the video will show it.
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../config.js';
import { AppError, MissingRequirementError, invalid, notFound } from '../core/errors.js';
import { withJobContext } from '../core/job-context.js';
import { FPS } from '../footage-fx/frames.js';
import { keptFor } from './cutout/keep.js';
import { ffmpeg, probe } from './ffmpeg.js';
import { faceOf } from './footage-effects.js';
import { cutOut, matteModelReady } from './matte.js';
import { frameShape, headSpan } from './silhouette.js';

const MOST_MS = 20_000;
const [W, H] = [540, 960]; // the picture the Edit screen draws: his take filled into 9:16
const GRID = Object.freeze({ w: 96, h: 170 }); // as silhouette.js reads a matte
const SOLID = 128;
const NOBODY_FOUND = 'You could not be found in this picture.';
let running = null; // { key, promise }: one cut-out at a time

/** The head box and what is under it, from one frame of the matte at GRID size. */
function boxesOf(grid) {
  const rows = Array.from({ length: GRID.h }, (_, y) => {
    let on = 0;
    for (let x = 0; x < GRID.w; x += 1) if (grid[y * GRID.w + x] >= SOLID) on += 1;
    return on / GRID.w;
  });
  const shape = frameShape(rows);
  if (!shape) throw invalid(NOBODY_FOUND);
  const span = headSpan(grid, 0, GRID.w, Math.round(shape.headTop * GRID.h), Math.round(shape.neck * GRID.h));
  return faceOf({ ...shape, head: { ...span, top: shape.headTop, bottom: shape.neck } }).him.boxes;
}

/** Writes matte.png (his cut-out of that one frame, W x H) into `dir` and returns { boxes }. */
async function make(dir, { file, frame, cut }) {
  const at = (name) => path.join(dir, name);
  const fill = `scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H}`;
  await ffmpeg(['-y', '-v', 'error', '-ss', String(frame / FPS), '-i', file, '-frames:v', '1', '-vf', fill, at('one.png')]);
  // the model reads a video: the one picture, held for a few frames
  await ffmpeg(['-y', '-v', 'error', '-loop', '1', '-framerate', String(FPS), '-t', '0.2', '-i', at('one.png'), '-c:v', 'libx264', '-crf', '8', '-pix_fmt', 'yuv420p', at('one.mp4')]);
  if (!(await cut({ video: at('one.mp4'), out: at('matte.mkv'), label: 'outline for Play it' }))) throw invalid(NOBODY_FOUND);
  await ffmpeg(['-y', '-v', 'error', '-i', at('matte.mkv'),
    '-frames:v', '1', '-vf', `scale=${W}:${H},format=gray`, at('matte.png'),
    '-frames:v', '1', '-vf', `scale=${GRID.w}:${GRID.h}:flags=area,format=gray`, '-f', 'rawvideo', at('grid.gray')]);
  const boxes = boxesOf(fs.readFileSync(at('grid.gray')));
  ['one.png', 'one.mp4', 'matte.mkv', 'grid.gray'].forEach((name) => fs.rmSync(at(name), { force: true }));
  return { boxes };
}

async function work({ take, frame, cut, ready }) {
  const root = path.join(paths.data, 'cache', 'fx-outline');
  const signal = AbortSignal.timeout(MOST_MS);
  const kept = await withJobContext({ signal, active: true, ownsLease: () => true }, () => keptFor({ what: 'fx-outline-1', take: take.sha256, frame }, (dir) => {
    if (!ready()) throw new MissingRequirementError('The cut-out model is not on this computer.', 'The video still shows the effect.');
    return make(dir, { file: take.path, frame, cut });
  }, { root }));
  return { boxes: kept.facts.boxes, matte: `data:image/png;base64,${fs.readFileSync(path.join(kept.dir, 'matte.png')).toString('base64')}` };
}

/** { boxes, matte } of the take's picture at `time` seconds: the boxes in the video's pixels, the matte a gray PNG. */
export async function outlineOf({ db, contentId, takeId, time, cut = cutOut, ready = matteModelReady }) {
  const take = db.get("SELECT path, sha256 FROM assets WHERE id = ? AND content_id = ? AND kind = 'take_video'", takeId, contentId);
  if (!take || !fs.existsSync(take.path)) throw notFound('Recording');
  const seconds = Number((await probe(take.path)).format?.duration) || 0;
  if (!(time >= 0 && time < seconds)) throw invalid('That moment is outside this recording.');
  const frame = Math.round(time * FPS);
  const key = `${take.sha256}:${frame}`;
  if (running?.key === key) return running.promise;
  if (running) throw new AppError('conflict', 'Another picture is still being worked on.', { status: 409, hint: 'Press Play it again in a moment.' });
  const promise = work({ take, frame, cut, ready }).finally(() => { running = null; });
  running = { key, promise };
  return promise;
}
