// Settings, "Old files and disk room": the films of videos he has posted, listed for him and deleted only when he presses.
// Every rule is checked again at the moment of deleting (nothing the screen says is trusted), and only the film
// (`video_path`) and its Facebook copy go: covers, captions, timings and every database row stay, so approvals, posts and
// results read as before. Only the route of src/web/api-films.js calls the delete: no job, no routine, no Telegram.
// Everything here is synchronous on purpose: no other request can change a post between the check and the delete.
import fs from 'node:fs';
import path from 'node:path';
import { targetPlatforms } from '../content/next-step.js';
import { conflict } from '../core/errors.js';
import { isNetworkPath } from '../core/safe-paths.js';
import { parseJson } from '../core/util.js';
import { chosenCover, realFileIn, realRenderDir } from '../media/cover-choice.js';
import { FB_FILE } from '../media/fb-version.js';
import { markFilm, watchLinks } from '../media/film-gone.js';
import { livePost } from '../publishing/post-check.js';

export const KEEP_DAYS = 7; // numbers, repairs and the Facebook copy may still need the film
// A post in one of these is not final: on its way, waiting for him, or on YouTube but not public yet.
const NOT_FINAL = new Set(['pending', 'scheduled', 'scheduled_remote', 'uploading', 'processing_remote', 'needs_reconciliation', 'held_for_review', 'uploaded_private', 'uploaded_unlisted']);
const FILE_JOBS = /^(content|publish|takes|shot|editor)\./; // a job of these that only waits will still read or write the files

/** Whether the posts of one video say its films must stay for now. */
function postsHold(db, contentId, posts, now) {
  const published = posts.filter((p) => p.state === 'published');
  if (!published.length || posts.some((p) => NOT_FINAL.has(p.state))) return true;
  if (published.some((p) => !(now - Date.parse(p.published_at) >= KEEP_DAYS * 86_400_000))) return true;
  if (!published.some((p) => p.remote_url || p.remote_id)) return true;
  // It never reached a platform he chose for it: it can only go there while the film is here.
  const chosen = targetPlatforms(db.get('SELECT target_platforms_json FROM content_items WHERE id = ?', contentId));
  if (chosen.some((platform) => !published.some((p) => p.platform === platform))) return true;
  // A failed or missed post can be sent again, with Retry or after a new OK, until that platform has the video.
  return posts.some((p) => ['failed', 'missed'].includes(p.state) && !livePost(db, contentId, p.platform, p.id));
}

/** The videos a job is working on, or waits to when it reads their files. */
function busyVideos(db) {
  const of = (table, id) => (id ? db.get(`SELECT content_id AS id FROM ${table} WHERE id = ?`, id)?.id : null);
  const jobs = db.all("SELECT type, status, payload_json FROM jobs WHERE status IN ('running', 'queued', 'paused')");
  return new Set(jobs.filter((j) => j.status === 'running' || FILE_JOBS.test(j.type)).flatMap((j) => {
    const p = parseJson(j.payload_json, {});
    return [p.contentId, of('posts', p.postId), of('renders', p.renderId), of('content_versions', p.versionId)];
  }));
}

/** A normal file standing directly in the render folder `dir` (already real), else null: never a link, never outside. */
function ownFile(dir, file) {
  try {
    if (!file || isNetworkPath(file) || fs.lstatSync(file).isSymbolicLink()) return null;
  } catch {
    return null;
  }
  const real = realFileIn(dir, file);
  return real && path.dirname(real).toLowerCase() === dir.toLowerCase() ? real : null;
}

/** A stored path as the disk knows it (links resolved), in lower case; one that is not there, as it is written. */
function realName(file) {
  try {
    if (!isNetworkPath(file)) return fs.realpathSync.native(file).toLowerCase();
  } catch {
    // not there: the written path says enough
  }
  return path.resolve(String(file)).toLowerCase();
}

/** The film files of one render folder; `remake`: a Facebook copy whose film is there, so the app can make it again. */
function filmsIn(dir, renders, kept) {
  const named = renders.filter((r) => r.status === 'succeeded').map((r) => [r.video_path, false]);
  const found = new Map();
  for (const [stored, copy] of [...named, [path.join(dir, FB_FILE), true]]) {
    const file = ownFile(dir, stored);
    if (file && !kept.has(file.toLowerCase())) found.set(file.toLowerCase(), { dir, file, copy, bytes: fs.statSync(file).size });
  }
  const film = [...found.values()].some((f) => !f.copy);
  return [...found.values()].map((f) => ({ ...f, remake: f.copy && film }));
}

/** What may go now: `rows` (one for each video, with its files) and `later` (posted films that must stay for now). */
function collect(db, now) {
  const posts = Map.groupBy(db.all('SELECT * FROM posts'), (p) => p.content_id);
  const lastPost = (id) => (posts.get(id) ?? []).filter((p) => p.state === 'published').map((p) => p.published_at ?? '').sort().at(-1);
  // The renders that went out. Another cut of the same video never did: nobody can watch it anywhere else, so it stays. Only an
  // earlier file that is the posted film itself, bit for bit, goes with it; one made later is unposted work.
  const sent = db.all(`SELECT r.id, r.content_id, r.created_at, r.video_sha256 FROM posts p JOIN approvals a ON a.id = p.approval_id
    JOIN renders r ON r.id = a.render_id WHERE p.state = 'published' ORDER BY r.created_at`);
  const used = new Set(sent.map((r) => r.id));
  const newest = new Map(sent.map((r) => [r.content_id, r.created_at]));
  const online = new Set(sent.map((r) => r.video_sha256).filter(Boolean));
  const wentOut = (r) => used.has(r.id) || (online.has(r.video_sha256) && r.created_at <= newest.get(r.content_id));
  const waiting = new Set(db.all(`SELECT a.render_id AS id FROM approvals a WHERE a.decision = 'approved' AND a.revoked_at IS NULL
    AND NOT EXISTS (SELECT 1 FROM posts p WHERE p.approval_id = a.id AND p.state = 'published')`).map((r) => r.id));
  // A render a newer version is being copied from (finished-reel.js keepRender), while that version has no film of its own.
  const copying = new Set(db.all(`SELECT json_extract(j.payload_json, '$.keepRender') AS id FROM content_items c
      JOIN jobs j ON j.idempotency_key = 'render:' || c.current_version_id
    WHERE NOT EXISTS (SELECT 1 FROM renders r WHERE r.version_id = c.current_version_id AND r.status = 'succeeded')`).map((r) => r.id));
  const busy = busyVideos(db);
  const holds = new Map();
  const held = (id) => holds.get(id) ?? holds.set(id, busy.has(id) || postsHold(db, id, posts.get(id) ?? [], now)).get(id);

  const renders = db.all('SELECT id, content_id, dir, status, video_path, video_sha256, created_at FROM renders').map((r) => ({ ...r, real: realRenderDir(r.dir) }));
  // Never a file that is also one of his own files, or that a render of another folder names.
  const elsewhere = renders.filter((r) => r.video_path).map((r) => [realName(r.video_path), r.real]).filter(([file, dir]) => path.dirname(file) !== dir?.toLowerCase());
  const kept = new Set([...db.all('SELECT path FROM assets').map((a) => realName(a.path)), ...elsewhere.map(([file]) => file)]);
  const folders = Map.groupBy(renders.filter((r) => r.real), (r) => r.real);
  const rows = new Map();
  const later = new Map();
  for (const [dir, inside] of folders) {
    // Every video that uses the folder must allow it; the row is the one posted last.
    const owners = [...new Set(inside.map((r) => r.content_id))];
    const [owner] = owners.filter(lastPost).sort((a, b) => lastPost(b).localeCompare(lastPost(a)));
    const files = owner ? filmsIn(dir, inside, kept) : [];
    if (!files.length) continue;
    const out = inside.every(wentOut);
    const free = out && !owners.some(held) && inside.every((r) => !waiting.has(r.id) && !copying.has(r.id));
    if (free) rows.set(owner, [...(rows.get(owner) ?? []), ...files]);
    else if (out || inside.some((r) => used.has(r.id))) later.set(owner, (later.get(owner) ?? 0) + sum(files));
  }
  return { rows, later, posts, lastPost };
}

const sum = (files) => files.reduce((n, f) => n + f.bytes, 0);

/** The list for the page: no path of the disk goes out, only addresses the app serves (`toUrl`). */
export function listFilms(db, { now = new Date(), toUrl = () => null } = {}) {
  const { rows, later, posts, lastPost } = collect(db, now);
  const list = [...rows].map(([id, files]) => {
    const item = db.get('SELECT title, language FROM content_items WHERE id = ?', id);
    const live = posts.get(id).filter((p) => p.state === 'published');
    const render = db.get(`SELECT r.dir, r.cover_path, r.cover_choice_json FROM posts p JOIN approvals a ON a.id = p.approval_id
      JOIN renders r ON r.id = a.render_id WHERE p.content_id = ? AND p.state = 'published' ORDER BY p.published_at DESC LIMIT 1`, id);
    const cover = chosenCover(render)?.file ?? (render ? realFileIn(render.dir, render.cover_path) : null);
    const copies = files.filter((f) => f.remake);
    return {
      id, title: item?.title ?? '', lang: item?.language === 'hinglish' ? 'hi-Latn' : '', coverUrl: cover ? toUrl(cover) : null, postedAt: lastPost(id), links: watchLinks(live),
      files: files.length, bytes: sum(files), copies: copies.length, copyBytes: sum(copies),
    };
  });
  return { rows: list, later: { count: later.size, bytes: [...later.values()].reduce((n, b) => n + b, 0) } };
}

// The day is noted first, so a stop in between leaves no video without its line. A full disk may refuse the note: then it is
// tried again after the film made room. Refused for another reason, the film stays: no screen could say what happened to it.
function remove({ dir, file }, at, unlink) {
  const note = (day) => {
    try {
      markFilm(dir, path.basename(file), day);
      return null;
    } catch (err) {
      return err.code ?? 'unknown';
    }
  };
  const refused = note(at);
  if (refused && refused !== 'ENOSPC') return false;
  try {
    unlink(file);
  } catch (err) {
    if (err.code !== 'ENOENT') { // another program holds it: it stays, and the list offers it again
      note(null);
      return false;
    }
  }
  if (refused) note(at);
  return true;
}

/**
 * His press: the films (or, with `copies`, only the Facebook copies) of the videos `ids` that still may go. `most` = how many
 * files his question named: were there more now, nothing goes and he is asked again.
 * -> { videos, files, bytes, held: files another program holds, stayed: videos that must now stay }. One line in the audit log.
 */
export function deleteFilms(db, { ids, copies = false, most = Infinity, now = new Date(), unlink = fs.unlinkSync }) {
  const { rows, later } = collect(db, now);
  const mine = [...new Set(ids)].map((id) => [id, (rows.get(id) ?? []).filter((f) => !copies || f.remake)]);
  if (mine.reduce((n, [, files]) => n + files.length, 0) > most) throw conflict('The list has changed', 'Look at the list again, then choose.');
  const done = [];
  let held = 0;
  for (const [id, files] of mine) {
    // Copies go first: if the app stops half way, the film is still listed and a second press finishes it.
    for (const f of files.toSorted((a, b) => Number(b.copy) - Number(a.copy))) {
      if (remove(f, now.toISOString(), unlink)) done.push({ id, bytes: f.bytes });
      else held += 1;
    }
  }
  const pieces = [...new Set(done.map((d) => d.id))];
  const stayed = [...new Set(ids)].filter((id) => !rows.has(id) && later.has(id)).length;
  const out = { files: done.length, bytes: sum(done), held, stayed };
  db.audit('owner', 'films.delete', null, { what: copies ? 'copies' : 'films', files: out.files, bytes: out.bytes, pieces, held, stayed });
  return { videos: pieces.length, ...out };
}
