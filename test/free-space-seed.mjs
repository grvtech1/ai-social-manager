// Made-up posted videos for the "Old files and disk room" tests: rows written straight into a throw-away database, small files
// in that database's throw-away media folder. Import './helpers.js' (freshDb) before this.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { paths } from '../src/config.js';

const DAY = 86_400_000;
export const ago = (days) => new Date(Date.now() - days * DAY).toISOString();
export const FILM = 'f'.repeat(1000);
export const COPY = 'c'.repeat(300);

let seq = 0;
export const uid = (prefix) => `${prefix}_${process.pid}_${(seq += 1)}`;

export function addPost(db, p, { platform = 'youtube', state = 'published', days = 20, url = null, remoteId = null, approval = p.approval, version = p.version } = {}) {
  const id = uid('post');
  const at = state === 'published' ? ago(days) : null;
  db.run(`INSERT INTO posts (id, content_id, platform, version_id, approval_id, state, mode, remote_url, remote_id, published_at, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, 'manual', ?, ?, ?, ?, ?)`, id, p.id, platform, version, approval, state, url, remoteId, at, ago(days), ago(days));
  return id;
}

export function addVersion(db, contentId, no = 1) {
  const id = uid('ver');
  db.run('INSERT INTO content_versions (id, content_id, version_no, package_json, content_hash, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    id, contentId, no, '{}', 'h', 'test', ago(40));
  return id;
}

export function addRender(db, contentId, versionId, { days = 30, dir = null, film = FILM, copy = null, status = 'succeeded', reusedFrom = null, videoPath = null } = {}) {
  const id = uid('rnd');
  const folder = dir ?? path.join(paths.media, contentId, id);
  fs.mkdirSync(folder, { recursive: true });
  const video = videoPath ?? path.join(folder, 'final.mp4');
  if (film !== null && !videoPath) fs.writeFileSync(video, film);
  if (copy !== null) fs.writeFileSync(path.join(folder, 'final_fb.mp4'), copy);
  const cover = path.join(folder, 'cover.png');
  const srt = path.join(folder, 'captions.srt');
  fs.writeFileSync(cover, 'cover');
  fs.writeFileSync(srt, 'captions');
  const sha = fs.existsSync(video) ? crypto.createHash('sha256').update(fs.readFileSync(video)).digest('hex') : null;
  db.run(`INSERT INTO renders (id, content_id, version_id, status, reused_from, dir, video_path, video_sha256, cover_path, srt_path, timings_json, duration_s, created_at, finished_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '{}', 30, ?, ?)`, id, contentId, versionId, status, reusedFrom, folder, video, sha, cover, srt, ago(days), ago(days));
  return { id, dir: folder, video, copy: path.join(folder, 'final_fb.mp4'), cover, srt };
}

export function addApproval(db, contentId, versionId, renderId, { revoked = false, days = 29 } = {}) {
  const id = uid('apr');
  db.run("INSERT INTO approvals (id, content_id, version_id, render_id, content_hash, decision, reviewer, created_at, revoked_at) VALUES (?, ?, ?, ?, 'h', 'approved', 'owner', ?, ?)",
    id, contentId, versionId, renderId, ago(days), revoked ? ago(1) : null);
  return id;
}

/** One video that was posted `days` ago: item, version, render with its files, approval and one published post. */
export function posted(db, { days = 20, title = 'A made-up video', copy = null, film = FILM, state = 'published', post = {}, targets = ['youtube'] } = {}) {
  const id = uid('cnt');
  db.run('INSERT INTO content_items (id, title, language, state, target_platforms_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)', id, title, 'en', state, JSON.stringify(targets), ago(40), ago(days));
  const version = addVersion(db, id);
  db.run('UPDATE content_items SET current_version_id = ? WHERE id = ?', version, id);
  const render = addRender(db, id, version, { film, copy, days: days + 10 });
  const approval = addApproval(db, id, version, render.id, { days: days + 9 });
  const p = { id, version, approval, render };
  p.post = addPost(db, p, { days, url: `https://www.youtube.com/watch?v=${id}`, ...post });
  return p;
}

export function addJob(db, type, payload, { status = 'running', key = null } = {}) {
  const id = uid('job');
  db.run('INSERT INTO jobs (id, type, payload_json, status, run_after, idempotency_key, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    id, type, JSON.stringify(payload), status, ago(0), key, ago(0), ago(0));
  return id;
}
