// The list of jobs says what each job is about (src/jobs/about.js): the video, the picture post or the paper reel.
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb } from './helpers.js';
import { enqueue, listJobs } from '../src/jobs/queue.js';
import { withAbout } from '../src/jobs/about.js';

const AT = '2026-12-01T10:00:00.000Z';
/** Puts a row in, with a made-up value in every column that must have one. */
function put(db, table, row) {
  const cols = db.all(`PRAGMA table_info(${table})`).filter((c) => Object.hasOwn(row, c.name) || (c.notnull && c.dflt_value === null));
  const value = (c) => row[c.name] ?? (/INT|REAL/i.test(c.type) ? 1 : c.name.endsWith('_json') ? '[]' : c.name.endsWith('_at') ? AT : `${table}-x`);
  db.run(`INSERT INTO ${table} (${cols.map((c) => c.name).join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`, ...cols.map(value));
}
const aboutOf = (db, type, payload) => {
  const { id } = enqueue(db, { type, payload });
  return withAbout(db, listJobs(db)).find((j) => j.id === id).about;
};

test('a job names its video: by the video itself, a post, a render or a run', () => {
  const db = freshDb();
  put(db, 'content_items', { id: 'c1', title: 'Three free AI tools' });
  put(db, 'posts', { id: 'p1', content_id: 'c1' });
  put(db, 'renders', { id: 'r1', content_id: 'c1' });
  put(db, 'voice_runs', { id: 'v1', content_id: 'c1', status: 'running' });
  put(db, 'ai_clip_runs', { id: 'a1', content_id: 'c1', status: 'running' });
  const video = { contentId: 'c1', title: 'Three free AI tools' };
  assert.deepEqual(aboutOf(db, 'content.render', { contentId: 'c1' }), video);
  assert.deepEqual(aboutOf(db, 'publish.post', { postId: 'p1' }), video);
  assert.deepEqual(aboutOf(db, 'content.fb_version', { renderId: 'r1' }), video);
  assert.deepEqual(aboutOf(db, 'voice.poll', { runId: 'v1' }), video);
  assert.deepEqual(aboutOf(db, 'aiclips.poll', { runId: 'a1' }), video);
});

test('a picture post and a paper reel have a title of their own', () => {
  const db = freshDb();
  put(db, 'image_posts', { id: 'i1', title: 'Five prompts' });
  put(db, 'riso_episodes', { id: 'ep_1', title: 'What a token is' });
  put(db, 'riso_voice_runs', { id: 'rvr_1', episode_id: 'ep_1', status: 'running' });
  assert.deepEqual(aboutOf(db, 'imagepost.make', { postId: 'i1' }), { contentId: null, title: 'Five prompts' });
  assert.deepEqual(aboutOf(db, 'riso.render', { episodeId: 'ep_1' }), { contentId: null, title: 'What a token is' });
  assert.deepEqual(aboutOf(db, 'riso.voice.poll', { runId: 'rvr_1' }), { contentId: null, title: 'What a token is' });
});

test('a job about nothing in particular, or about something that is gone, says so', () => {
  const db = freshDb();
  assert.equal(aboutOf(db, 'ops.backup', {}), null);
  assert.equal(aboutOf(db, 'content.render', { contentId: 'gone' }), null);
  assert.equal(aboutOf(db, 'noop', { contentId: 7 }), null, 'an odd id is not asked for');
});
