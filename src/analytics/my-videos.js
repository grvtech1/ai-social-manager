// "Meri videos" on Home: every video file you put in data/uploads/my-videos (posted or only recorded).
// The folder lives under uploads because only media/, exports/ and uploads/ are served to the
// dashboard. A tracked post (Results → Published links) can name one of these files; its card then
// shows that post's numbers. Cover: an image with the same name next to the video (lambi-chat.mp4 +
// lambi-chat.png), else one frame taken from the video into the folder's .frames/.
import fs from 'node:fs';
import path from 'node:path';
import { invalid } from '../core/errors.js';
import { ffmpeg } from '../media/ffmpeg.js';
import { postsByVideoFile, setTrackedVideoFile } from './tracked-links.js';

export const MY_VIDEOS_FOLDER = 'my-videos';
const VIDEO_EXT = new Set(['.mp4', '.m4v', '.mov', '.webm']);
const COVER_EXT = new Set(['.png', '.jpg', '.jpeg', '.webp']);
const FRAMES = '.frames';

const isVideoName = (name) => VIDEO_EXT.has(path.extname(name).toLowerCase()) && !name.startsWith('.');
const titleFromName = (name) => path.parse(name).name.replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim();

function readFolder(dir) {
  try {
    return fs.readdirSync(dir);
  } catch (err) {
    if (err.code === 'ENOENT') return [];
    throw err;
  }
}

function sameNameCover(dir, name, names) {
  const base = path.parse(name).name.toLowerCase();
  const hit = names.find((f) => COVER_EXT.has(path.extname(f).toLowerCase()) && path.parse(f).name.toLowerCase() === base);
  return hit ? path.join(dir, hit) : null;
}

// One second in; a clip shorter than that gets its first frame. Only plain local video files are
// read (a renamed playlist or text file is refused), and the output name is literal (-update 1):
// a "%d" in a file name would otherwise turn it into a numbered pattern.
async function ffmpegFrame(video, out) {
  const grab = (at) => ffmpeg(['-protocol_whitelist', 'file', '-format_whitelist', 'mov,mp4,m4a,3gp,3g2,mj2,matroska,webm', '-ss', at, '-i', video,
    '-frames:v', '1', '-update', '1', '-vf', 'scale=540:-2', '-q:v', '4', out], { timeoutMs: 60_000 });
  try {
    await grab('1');
  } catch {
    await grab('0');
  }
  if (!fs.existsSync(out) || fs.statSync(out).size === 0) await grab('0');
}

const FRAME_WAIT_MS = 4_000; // a page load waits this long for new covers; slower ones show on the next load
const pending = new Map(); // frame file → promise, so two page loads never run ffmpeg twice for one video
const failed = new Set(); // "frame file|video mtime": not retried every 30 s; a changed video is tried again
let queue = Promise.resolve(); // one ffmpeg at a time (8 GB laptop)

const freshFrame = (out, stat) => fs.existsSync(out) && fs.statSync(out).mtimeMs >= stat.mtimeMs;

/** Queue a frame for a video unless it exists, is queued, or failed before. Returns the job or null. */
function queueFrame(video, stat, out, makeFrame) {
  if (freshFrame(out, stat)) return null;
  const key = `${out}|${stat.mtimeMs}`;
  if (failed.has(key)) return null;
  if (!pending.has(out)) {
    const tmp = `${out}.${process.pid}.tmp.jpg`;
    const make = async () => {
      try {
        fs.mkdirSync(path.dirname(out), { recursive: true });
        await makeFrame(video, tmp);
      } catch {
        fs.rmSync(tmp, { force: true });
        failed.add(key); // ffmpeg cannot read this video: no frame only means the card shows a play icon
        return;
      }
      try {
        fs.renameSync(tmp, out);
      } catch (err) {
        fs.rmSync(tmp, { force: true });
        // No frame was written under the expected name: do not run ffmpeg again on every load.
        // EPERM/EBUSY = the old frame is open in the browser on Windows: the next load tries again.
        if (err.code === 'ENOENT') failed.add(key);
      }
    };
    const job = queue.then(make).finally(() => pending.delete(out));
    queue = job;
    pending.set(out, job);
  }
  return pending.get(out);
}

/** Every video in the folder, newest first, with its cover and the posts that name it. */
export async function listMyVideos(db, { dir, toUrl = () => null, makeFrame = ffmpegFrame, frameWaitMs = FRAME_WAIT_MS } = {}) {
  const names = readFolder(dir);
  // Windows names ignore case: a file renamed LambiChat.mp4 → lambichat.mp4 keeps its posts.
  const posts = new Map([...postsByVideoFile(db)].map(([name, list]) => [name.toLowerCase(), list]));
  const found = [];
  for (const name of names.filter(isVideoName)) {
    const file = path.join(dir, name);
    let stat;
    try {
      stat = fs.statSync(file);
    } catch {
      continue; // removed while listing
    }
    if (!stat.isFile()) continue;
    const cover = sameNameCover(dir, name, names);
    const frame = path.join(dir, FRAMES, `${name}.jpg`);
    found.push({ name, file, stat, cover, frame, job: cover ? null : queueFrame(file, stat, frame, makeFrame) });
  }
  // New covers are made in the background: wait a little, never long (a broken file must not hold up Home).
  const jobs = found.map((f) => f.job).filter(Boolean);
  if (jobs.length) {
    let timer;
    await Promise.race([Promise.all(jobs), new Promise((resolve) => { timer = setTimeout(resolve, frameWaitMs); })]);
    clearTimeout(timer);
  }
  const videos = found.map(({ name, file, stat, cover, frame }) => {
    const linked = posts.get(name.toLowerCase()) ?? [];
    const coverFile = cover ?? (freshFrame(frame, stat) ? frame : null);
    const dates = linked.map((p) => p.publishedAt).filter(Boolean).sort();
    return {
      name,
      title: linked.find((p) => p.title)?.title ?? titleFromName(name),
      publishedAt: dates[0] ?? null,
      addedAt: stat.mtime.toISOString(),
      sizeMb: Math.round(stat.size / 104_857.6) / 10,
      videoUrl: toUrl(file),
      coverUrl: coverFile ? toUrl(coverFile) : null,
      posts: linked.map(({ title, publishedAt, ...post }) => post),
    };
  });
  return videos.sort((a, b) => (b.publishedAt ?? b.addedAt).localeCompare(a.publishedAt ?? a.addedAt));
}

/** Point a tracked post at a video in the folder (a plain file name from the list), or clear it. */
export function linkMyVideo(db, id, file, { dir }) {
  const name = typeof file === 'string' ? file.trim() : '';
  if (!name) return setTrackedVideoFile(db, id, null);
  if (name !== path.basename(name) || name.includes('/') || name.includes('\\') || !isVideoName(name)) throw invalid('Video: pick a file from the list');
  if (!readFolder(dir).includes(name)) throw invalid(`Video: ${name} is not in the my-videos folder`);
  return setTrackedVideoFile(db, id, name);
}
