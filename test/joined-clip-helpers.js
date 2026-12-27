// A made-up "Edit joined his cuts" for a version: the takes.join job row and, when it finished, the joined clip.
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../src/config.js';
import { nowIso } from '../src/core/util.js';

export function madeAsset(db, contentId, id, kind, { meta = {}, file = `made-up/${id}`, origin = 'user_upload' } = {}) {
  db.run("INSERT INTO assets (id, kind, path, original_name, origin, usage_rights, content_id, meta_json, created_at) VALUES (?, ?, ?, ?, ?, 'owned', ?, ?, ?)",
    id, kind, file, `${id}.mp4`, origin, contentId, JSON.stringify(meta), nowIso());
  return id;
}

/** `done` false: the join has not finished, so there is no clip yet. Returns the joined clip's asset id. */
export function joinClip(db, contentId, versionId, { done = true } = {}) {
  db.run("INSERT INTO jobs (id, type, payload_json, status, run_after, created_at, updated_at) VALUES (?, 'takes.join', ?, ?, ?, ?, ?)",
    `job_${versionId}`, JSON.stringify({ contentId, editorVersionId: versionId }), done ? 'succeeded' : 'running', nowIso(), nowIso(), nowIso());
  if (!done) return null;
  fs.mkdirSync(paths.uploads, { recursive: true });
  const file = path.join(paths.uploads, `joined-${versionId}.mp4`);
  fs.writeFileSync(file, 'made up');
  return madeAsset(db, contentId, `ast_join_${versionId}`, 'presenter_video', { file, meta: { editorVersionId: versionId, joinedFrom: { engine: 'points', segments: [] } } });
}
