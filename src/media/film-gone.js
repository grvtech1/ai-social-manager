// The film of a posted video can be deleted by him (Settings, "Old files and disk room": src/ops/films.js). The day is kept
// in a small file beside the cover, so that every reader of the film can say what happened instead of "missing".
import fs from 'node:fs';
import path from 'node:path';
import { isNetworkPath } from '../core/safe-paths.js';

export const MARKER = 'film-deleted.json';

function marked(dir) {
  try {
    const got = JSON.parse(fs.readFileSync(path.join(dir, MARKER), 'utf8'));
    return got && typeof got === 'object' && !Array.isArray(got) ? got : {};
  } catch {
    return {};
  }
}

/** Keeps (or, with `at` null, takes back) the day the file `name` of this render folder was deleted. */
export function markFilm(dir, name, at) {
  const rest = Object.entries(marked(dir)).filter(([key]) => key !== name);
  fs.writeFileSync(path.join(dir, MARKER), JSON.stringify(Object.fromEntries(at === null ? rest : [...rest, [name, at]])));
}

/** Is the film of a render still on this computer? A stored path is not trusted: a network address is never opened. */
export const filmIsHere = (file) => Boolean(file) && !isNetworkPath(file) && fs.existsSync(file);

/** When he deleted this render's film; null while the file is there, or when it went some other way. */
export function filmDeletedAt(render) {
  const { dir, video_path: video } = render ?? {};
  if (!dir || !video || isNetworkPath(dir) || isNetworkPath(video) || fs.existsSync(video)) return null;
  const at = marked(dir)[path.basename(video)];
  return typeof at === 'string' && !Number.isNaN(Date.parse(at)) ? at : null;
}

/** What a screen is told about a deleted film: the day and where to watch the video; null while there is nothing to say. */
export function filmGone(db, contentId, render) {
  const at = filmDeletedAt(render);
  return at ? { at, links: watchLinks(db.all('SELECT platform, state, remote_url, remote_id FROM posts WHERE content_id = ?', contentId)) } : null;
}

const DAY = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

/** The one sentence a refusal or a check says about such a film. */
export const filmDeletedLine = (at) => `The video file was deleted from this computer on ${DAY.format(new Date(at))}.`;

const PLATFORMS = ['youtube', 'instagram', 'facebook'];

/** Where a video can be watched: the link of each platform's published post (YouTube also from its id alone). */
export function watchLinks(posts) {
  return PLATFORMS.flatMap((platform) => {
    const live = posts.filter((p) => p.platform === platform && p.state === 'published');
    const kept = live.find((p) => /^https:\/\//.test(p.remote_url ?? ''))?.remote_url;
    const made = platform === 'youtube' ? live.find((p) => /^[\w-]+$/.test(p.remote_id ?? ''))?.remote_id : null;
    const url = kept ?? (made ? `https://youtu.be/${made}` : null);
    return url ? [{ platform, url }] : [];
  });
}
