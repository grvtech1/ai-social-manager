// "Meri videos" on Home: every video file you put in data/uploads/my-videos (posted or only recorded),
// and every video the app itself published (17 Oct: the bookshelf Reel went out from the app and was
// missing here). The folder lives under uploads because only media/, exports/ and uploads/ are served
// to the dashboard. A tracked post (Results → Published links) can name one of these files; its card
// then shows that post's numbers. Cover: an image with the same name next to the video (lambi-chat.mp4 +
// lambi-chat.png), else one frame taken from the video into the folder's .frames/; an app video shows
// the cover he chose.
import fs from 'node:fs';
import path from 'node:path';
import { invalid } from '../core/errors.js';
import { ffmpeg } from '../media/ffmpeg.js';
import { byPlatform, postNumbersMany, postsByVideoFile, setTrackedVideoFile } from './tracked-links.js';
import { numbersMissing } from './snapshots.js';
import { verdictsByContent } from './why-views.js';
import { filmDeletedAt } from '../media/film-gone.js';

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

const existing = (file) => (file && fs.existsSync(file) ? file : null);
// A file removed between the check and the read leaves its card without a size, never the whole list failing.
const sizeMbOf = (file) => {
  try {
    return Math.round(fs.statSync(file).size / 104_857.6) / 10;
  } catch {
    return null;
  }
};
// One post, however its link was written (a trailing slash, a query, the host's case).
const sameLink = (u) => {
  try {
    const url = new URL(u);
    return `${url.host.toLowerCase()}${url.pathname.replace(/\/+$/, '')}`;
  } catch {
    return String(u ?? '');
  }
};

/**
 * The videos the app published (Studio → Publish, or recorded as posted by hand): one card per video with its
 * render's file, the cover he chose (else the render's own) and each post's latest numbers.
 */
function appVideos(db, toUrl) {
  const rows = db.all(`SELECT p.id, p.content_id, p.platform, p.remote_url, p.published_at, c.title, a.render_id
    FROM posts p JOIN content_items c ON c.id = p.content_id LEFT JOIN approvals a ON a.id = p.approval_id
    WHERE p.state = 'published' AND p.remote_url IS NOT NULL`);
  // Home loads this every time: the renders and every post's numbers come in one query each.
  const numbers = postNumbersMany(db, rows);
  const verdicts = rows.length ? verdictsByContent(db) : new Map();
  const renderIds = [...new Set(rows.map((r) => r.render_id).filter(Boolean))];
  const renders = new Map(renderIds.length
    ? db.all(`SELECT id, dir, video_path, cover_path, finished_at FROM renders WHERE id IN (${renderIds.map(() => '?').join(',')})`, ...renderIds).map((r) => [r.id, r])
    : []);
  const groups = new Map();
  for (const r of rows) groups.set(r.content_id, [...(groups.get(r.content_id) ?? []), r]);
  return [...groups.values()].map((posts) => {
    // the render of its latest post (a newer version republished replaces the older picture)
    const latest = [...posts].sort((a, b) => String(b.published_at ?? '').localeCompare(String(a.published_at ?? ''))).find((p) => p.render_id);
    const render = latest ? renders.get(latest.render_id) ?? null : null;
    const video = existing(render?.video_path);
    const cover = existing(render?.cover_path);
    const dates = posts.map((p) => p.published_at).filter(Boolean).sort();
    return {
      name: `app-${posts[0].content_id}`,
      source: 'app',
      title: posts[0].title,
      publishedAt: dates[0] ?? null,
      addedAt: render?.finished_at ?? dates[0] ?? new Date(0).toISOString(),
      sizeMb: video ? sizeMbOf(video) : null,
      videoUrl: video ? toUrl(video) : null,
      filmDeletedAt: filmDeletedAt(render),
      coverUrl: cover ? toUrl(cover) : null,
      // `missing`: no number yet where one should be by now (Home offers to ask for it again).
      posts: [...posts].sort(byPlatform).map((p) => ({ id: p.id, platform: p.platform, url: p.remote_url, ...numbers.get(p.id), missing: numbersMissing(p.published_at, numbers.get(p.id)) })),
      // What its numbers say (Results → Views kyun?), for one line on the card.
      why: verdicts.get(posts[0].content_id) ?? null,
    };
  });
}

/** Every video in the folder and every video the app published, newest first, with its cover and its posts. */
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
  // A post already shown on a folder card (its link named that file) is not shown a second time.
  const onCards = new Set(found.flatMap((f) => posts.get(f.name.toLowerCase()) ?? []).map((p) => sameLink(p.url)));
  const fromApp = appVideos(db, toUrl).filter((v) => !v.posts.some((p) => onCards.has(sameLink(p.url))));
  return [...videos, ...fromApp].sort((a, b) => (b.publishedAt ?? b.addedAt).localeCompare(a.publishedAt ?? a.addedAt));
}

/** Point a tracked post at a video in the folder (a plain file name from the list), or clear it. */
export function linkMyVideo(db, id, file, { dir }) {
  const name = typeof file === 'string' ? file.trim() : '';
  if (!name) return setTrackedVideoFile(db, id, null);
  if (name !== path.basename(name) || name.includes('/') || name.includes('\\') || !isVideoName(name)) throw invalid('Video: pick a file from the list');
  if (!readFolder(dir).includes(name)) throw invalid(`Video: ${name} is not in the my-videos folder`);
  return setTrackedVideoFile(db, id, name);
}
