// Made-up finished videos for the note tests: an item, a version with three made-up points, and a succeeded render with its video
// file (a few bytes, never played) and, when asked, a caption file. Not a test file.
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../src/config.js';
import { getSettings } from '../src/core/settings.js';
import { newId, nowIso } from '../src/core/util.js';
import { addVersion, createContentItem } from '../src/content/store.js';
import { getIdea } from '../src/research/ideas.js';
import { packageFromIdea } from '../src/scripting/template.js';

export const LINES = Object.freeze(['Open the settings page. Press the blue button.', 'Type a made up name. Then press save.', 'That is the whole trick. Follow for more.']);

/** A valid package with three made-up points. */
export function notePackage(db, { title = 'Made-up video', lines = LINES } = {}) {
  const pkg = packageFromIdea(getIdea('agents-explained'), getSettings(db));
  return { ...pkg, topic: { ...pkg.topic, title }, scenes: lines.map((narration, i) => ({ ...pkg.scenes[i], id: `s${i + 1}`, narration })) };
}

/** A succeeded render for a version: `srt` = the caption file's text, `sha` = another render's, when it is the very same film. */
export function addRender(db, contentId, versionId, { seconds = 24, srt = null, timings = null, finished = true, sha = null } = {}) {
  const renderId = newId('rnd');
  const dir = path.join(paths.media, contentId, renderId);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'final.mp4');
  fs.writeFileSync(file, `made-up video ${renderId}`);
  const captions = srt === null ? null : path.join(dir, 'captions.srt');
  if (captions) fs.writeFileSync(captions, srt);
  db.run('INSERT INTO renders (id, content_id, version_id, status, dir, video_path, video_sha256, srt_path, duration_s, timings_json, created_at, finished_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    renderId, contentId, versionId, finished ? 'succeeded' : 'failed', dir, file, sha ?? `made-up-${renderId}`, captions, seconds,
    JSON.stringify(timings ?? { scenes: [{ sceneId: 's1', start: 0, end: 8 }, { sceneId: 's2', start: 8, end: 16 }, { sceneId: 's3', start: 16, end: seconds }] }), nowIso(), nowIso());
  return { renderId, dir, file, sha: sha ?? `made-up-${renderId}` };
}

/** A new finished video in review: { contentId, versionId, renderId, file }. */
export function finishedVideo(db, { title = 'Made-up video', ...render } = {}) {
  const item = createContentItem(db, { title, series: 'fixture', pillar: 'tutorial', platforms: ['youtube'] });
  const version = addVersion(db, item.id, notePackage(db, { title }), { createdBy: 'test' });
  return { contentId: item.id, versionId: version.id, ...addRender(db, item.id, version.id, render) };
}

/** The video comes back: a new version of the same item with its own finished render. */
export function newVersion(db, contentId, { title = 'Made-up video', lines, ...render } = {}) {
  const version = addVersion(db, contentId, notePackage(db, { title, lines }), { createdBy: 'test', note: 'the new cut' });
  return { versionId: version.id, ...addRender(db, contentId, version.id, render) };
}
