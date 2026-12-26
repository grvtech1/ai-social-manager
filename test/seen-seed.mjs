// Made-up videos for the "Have I shown this before?" tests: the rows the app would hold after a video was made and posted.
// Import it after test/env.mjs (node --import ./test/env.mjs), so paths point at a throw-away folder. Not a test file.
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../src/config.js';

export const POINT = 8; // seconds each made-up point lasts

export const packageOf = ({ first, line, points = [], inserts, takePlan } = {}) => ({
  cover: { text: line ?? 'A made-up line' },
  scenes: [{ id: 's1', narration: first ?? 'Ek nayi baat sunte jao', visual: { type: 'title', headline: line ?? 'A made-up line' } },
    ...points.map((broll, i) => ({ id: `s${i + 2}`, narration: `Point number ${i + 2} is here`, visual: { type: 'list' }, ...(broll ? { broll } : {}) }))],
  ...(inserts ? { editSettings: { inserts } } : {}),
  ...(takePlan ? { takePlan } : {}),
});

const timingsOf = (pkg, extra) => ({ scenes: pkg.scenes.map((s, i) => ({ sceneId: s.id, start: i * POINT, end: i * POINT + POINT })), ...extra });

/**
 * One video. posted: ISO time it went out (null: not posted). video: 'file' writes a stand-in file, a path is used as it is,
 * null leaves the render without a file. render: false makes no render at all.
 */
export function addVideo(db, id, { title = `Made-up video ${id}`, posted = null, pkg = packageOf(), video = 'file', render = true, status = 'succeeded', timings = null, sample = 0, platforms = ['instagram'], typed = false } = {}) {
  const at = posted ?? '2026-12-20T10:00:00.000Z';
  const versionId = `ver_${id}`;
  db.run('INSERT INTO content_items (id, title, language, state, current_version_id, sample, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', id, title, 'hi', posted ? 'published' : 'in_review', versionId, sample, at, at);
  db.run('INSERT INTO content_versions (id, content_id, version_no, package_json, content_hash, created_by, created_at) VALUES (?, ?, 1, ?, ?, ?, ?)', versionId, id, JSON.stringify(pkg), `h-${id}`, 'owner', at);
  let file = null;
  if (render) {
    const dir = path.join(paths.media, id, `rnd_${id}`);
    fs.mkdirSync(dir, { recursive: true });
    if (video === 'file') { file = path.join(dir, 'final.mp4'); fs.writeFileSync(file, 'made-up'); } else file = video;
    db.run('INSERT INTO renders (id, content_id, version_id, status, dir, video_path, duration_s, timings_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      `rnd_${id}`, id, versionId, status, dir, file, pkg.scenes.length * POINT, JSON.stringify(timings ?? timingsOf(pkg)), at);
  }
  if (posted) {
    for (const platform of platforms) addPost(db, id, { platform, versionId, at: posted, mode: typed ? 'manual' : 'auto' });
  }
  return { id, versionId, video: file };
}

/** One row of the posts table: published at `at`, or queued for `at` in any other state. */
export function addPost(db, id, { state = 'published', platform = 'instagram', versionId = `ver_${id}`, at = '2026-12-12T12:00:00.000Z', mode = 'auto' } = {}) {
  db.run('INSERT INTO posts (id, content_id, platform, version_id, approval_id, state, mode, scheduled_at, published_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    `post_${id}_${platform}_${versionId}`, id, platform, versionId, `apr_${id}`, state, mode, at, state === 'published' ? at : null, at, at);
}

/** A newer version of a video, with its own render (`video`) or none. It becomes the current one. */
export function addNewerVersion(db, id, pkg, { video = null } = {}) {
  const versionId = `ver2_${id}`;
  const at = '2026-12-22T10:00:00.000Z';
  db.run('INSERT INTO content_versions (id, content_id, version_no, package_json, content_hash, created_by, created_at) VALUES (?, ?, 2, ?, ?, ?, ?)', versionId, id, JSON.stringify(pkg), `h2-${id}`, 'owner', at);
  db.run('UPDATE content_items SET current_version_id = ? WHERE id = ?', versionId, id);
  if (video) db.run('INSERT INTO renders (id, content_id, version_id, status, dir, video_path, duration_s, timings_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', `rnd2_${id}`, id, versionId, 'succeeded', path.dirname(video), video, 8, JSON.stringify(timingsOf(pkg)), at);
  return versionId;
}

export function addAsset(db, id, sha) {
  db.run('INSERT INTO assets (id, kind, path, sha256, origin, usage_rights, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', id, 'video', path.join(paths.uploads, `${id}.mp4`), sha, 'upload', 'owned', '2026-12-01T00:00:00.000Z');
}

export const dayOf = (n) => `2026-12-${String(n).padStart(2, '0')}T12:00:00.000Z`;
