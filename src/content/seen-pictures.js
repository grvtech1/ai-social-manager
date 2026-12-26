// The small pictures of a repeat finding: one frame of a finished video, 270x480, kept beside its render
// (<render folder>/seen/<ms>.jpg), made on first ask and served through /files/. Only files inside the app's media folder are
// read: a path stored in the database is never trusted on its own (safe-paths.js), and nothing here comes from a request.
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../config.js';
import { insideDir, isNetworkPath } from '../core/safe-paths.js';
import { ffmpeg } from '../media/ffmpeg.js';
import { mediaUrl } from '../web/http.js';

export const PICTURE = Object.freeze({ w: 270, h: 480, most: 10, atOnce: 2 });

const inMedia = (file) => Boolean(file) && !isNetworkPath(file) && insideDir(paths.media, file);

/** What a print can show for the moment `shot` of a render: the kept picture, one to make later, or why there is none. */
export function pictureSlot(render, shot, failed = new Set()) {
  if (shot === null || shot === undefined) return { picture: { state: 'none', url: null }, make: null };
  const gone = { picture: { state: 'gone', url: null }, make: null };
  const video = render?.video_path;
  if (!inMedia(video)) return gone;
  const length = Number(render.duration_s) || 0;
  const at = Math.max(0, length ? Math.min(shot, length - 0.1) : shot);
  const file = path.join(path.dirname(video), 'seen', `${Math.round(at * 1000)}.jpg`);
  const url = mediaUrl(paths.data, file);
  if (!url) return gone;
  if (fs.existsSync(file)) return { picture: { state: 'ready', url }, make: null };
  if (failed.has(file)) return { picture: { state: 'failed', url: null }, make: null };
  if (render.status !== 'succeeded' || !fs.existsSync(video)) return gone;
  return { picture: { state: 'later', url: null }, make: { video, file, at } };
}

/** One seek and one frame. Written under another name first, so a half made file is never served. */
export async function makePicture({ video, file, at }) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const part = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}.jpg`;
  try {
    await ffmpeg(['-v', 'error', '-ss', at.toFixed(3), '-i', video, '-an', '-frames:v', '1',
      '-vf', `scale=${PICTURE.w}:${PICTURE.h}:force_original_aspect_ratio=increase:flags=area,crop=${PICTURE.w}:${PICTURE.h}`, '-q:v', '4', '-update', '1', part], { timeoutMs: 30_000 });
    fs.renameSync(part, file);
  } finally {
    fs.rmSync(part, { force: true });
  }
}

const running = new Map(); // file -> its work: Check drawn again while the pictures are being made waits for the same work

function once(make, job) {
  const now = running.get(job.file) ?? Promise.resolve(make(job)).finally(() => running.delete(job.file));
  running.set(job.file, now);
  return now;
}

/** Makes at most PICTURE.most missing pictures, PICTURE.atOnce at a time; answers the files that could not be made. */
export async function makePictures(jobs, { log, make = makePicture } = {}) {
  const wanted = [...new Map(jobs.map((job) => [job.file, job])).values()].slice(0, PICTURE.most);
  const failed = new Set();
  const worker = async (from) => {
    for (let i = from; i < wanted.length; i += PICTURE.atOnce) {
      try {
        await once(make, wanted[i]);
      } catch (err) {
        log?.warn?.(`repeat check: a picture could not be made: ${String(err?.message ?? err).slice(0, 160)}`);
        failed.add(wanted[i].file);
      }
    }
  };
  await Promise.all(Array.from({ length: PICTURE.atOnce }, (_, from) => worker(from)));
  return failed;
}
