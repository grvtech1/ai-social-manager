// Small stills of a take for the Takes tab (each attempt shown by a frame from its middle): made
// once with FFmpeg, one at a time (a page full of thumbnails never starts many FFmpegs at once), and
// kept under data/media/take-frames/<take id>/<ms>.jpg. A take's folder holds at most MAX_PER_TAKE.
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../config.js';
import { ffmpeg } from './ffmpeg.js';
import { insideDir } from '../core/safe-paths.js';
import { sha256 } from '../core/util.js';
import { AppError } from '../core/errors.js';

const MAX_PER_TAKE = 120;
// Stills waiting to be made: more than this and the next is refused (a page never asks for so many).
const MAX_PENDING = 20;
export const FRAME = Object.freeze({ w: 216, h: 384 });
const UPRIGHT = `scale=${FRAME.w}:${FRAME.h}:force_original_aspect_ratio=increase,crop=${FRAME.w}:${FRAME.h}`;
/** The whole picture instead: for a clip of any shape. */
export const WHOLE_STILL = 'scale=w=iw*sar:h=ih,scale=320:320:force_original_aspect_ratio=decrease';
// An asset id as the app makes them (also what an imported cloud result must look like).
const ID = /^[a-z]{2,4}_[a-z0-9]{6,40}$/;
let queue = Promise.resolve();
let pending = 0;

const root = () => path.join(paths.media, 'take-frames');

/**
 * The folder of a take's stills (also removed with the take), or null for an id the app would not
 * make (a restored backup could hold one with a path in it).
 */
export function takeFramesDir(takeId) {
  if (!ID.test(String(takeId))) return null;
  const dir = path.join(root(), takeId);
  return insideDir(root(), path.join(dir, 'x.jpg')) ? dir : null;
}

/** The still of `take` ({ id, path }) at `t` seconds: its file, made the first time it is asked for. `copy`: `path` is a changed copy of it (its name says which), so its stills are not those of the original. */
export function takeFrame(take, t, shape = UPRIGHT, { copy = false } = {}) {
  // To a tenth of a second: a still for every millisecond would be the same picture made again.
  const ms = Math.max(0, Math.round(t * 10) * 100);
  const dir = takeFramesDir(take.id);
  if (!dir) return Promise.reject(new AppError('invalid', 'Not a take of this app', { status: 404 }));
  const file = path.join(dir, `${ms}${copy ? `-${sha256(path.basename(take.path)).slice(0, 8)}` : ''}.jpg`);
  if (fs.existsSync(file)) return Promise.resolve(file);
  if (!fs.existsSync(take.path)) return Promise.reject(new AppError('not_found', 'The file of this take is gone', { status: 404 }));
  if (pending >= MAX_PENDING) return Promise.reject(new AppError('busy', 'Too many stills asked for at once: try again in a moment', { status: 503 }));
  pending += 1;
  const job = queue.then(async () => {
    if (fs.existsSync(file)) return file;
    fs.mkdirSync(dir, { recursive: true });
    const old = fs.readdirSync(dir).filter((n) => n.endsWith('.jpg'));
    if (old.length >= MAX_PER_TAKE) {
      const byAge = old.map((n) => ({ n, at: fs.statSync(path.join(dir, n)).mtimeMs })).sort((a, b) => a.at - b.at);
      for (const { n } of byAge.slice(0, old.length - MAX_PER_TAKE + 1)) fs.rmSync(path.join(dir, n), { force: true });
    }
    const part = `${file}.part.jpg`;
    try {
      // Past the end of the take FFmpeg writes nothing (and may say so as an error): no still to show.
      const none = () => new AppError('not_found', 'No picture at that time', { status: 404 });
      await ffmpeg(['-y', '-v', 'error', '-ss', (ms / 1000).toFixed(3), '-i', take.path, '-frames:v', '1', '-vf', shape, '-q:v', '5', part], { timeoutMs: 60_000 }).catch((err) => {
        throw fs.existsSync(part) ? err : none();
      });
      if (!fs.existsSync(part)) throw none();
      fs.renameSync(part, file);
    } finally {
      fs.rmSync(part, { force: true });
    }
    return file;
  }).finally(() => {
    pending -= 1;
  });
  queue = job.catch(() => {});
  return job;
}
