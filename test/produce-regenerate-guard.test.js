// A second script job for the same video is refused while one is queued, running or paused: two clicks (or a click after the
// screen stopped waiting) would otherwise write two scripts and chain two renders.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb } from './helpers.js';
import { createContentItem } from '../src/content/store.js';
import { regenerate } from '../src/content/produce.js';

const MESSAGE = 'A script is already being written for this video.';
const scriptJobs = (db, id) => db.all("SELECT * FROM jobs WHERE type = 'content.script' AND json_extract(payload_json, '$.contentId') = ?", id);
const item = (db, title = 'Video') => createContentItem(db, { title, series: 'ai-in-30', pillar: 'tutorial' });

test('a script regenerate while a script job is queued, running or paused is a 409 with a plain message and adds no job', () => {
  const db = freshDb();
  for (const status of ['queued', 'running', 'paused']) {
    const v = item(db, status);
    const first = regenerate(db, v.id, 'script');
    db.run('UPDATE jobs SET status = ? WHERE id = ?', status, first.id);
    assert.throws(() => regenerate(db, v.id, 'script', { instructions: 'shorter' }), (e) => e.status === 409 && e.message === MESSAGE, status);
    assert.equal(scriptJobs(db, v.id).length, 1, status);
  }
});

test('once the script job is done, failed or cancelled, a new one can be asked for', () => {
  const db = freshDb();
  const v = item(db);
  for (const status of ['succeeded', 'failed', 'cancelled']) {
    const job = regenerate(db, v.id, 'script');
    db.run('UPDATE jobs SET status = ? WHERE id = ?', status, job.id);
  }
  assert.equal(scriptJobs(db, v.id).length, 3);
  assert.equal(regenerate(db, v.id, 'script').status, 'queued');
});

test('another video\'s script job does not block, and render and qc are not blocked by a script job', () => {
  const db = freshDb();
  const a = item(db, 'A');
  const b = item(db, 'B');
  regenerate(db, a.id, 'script');
  assert.equal(regenerate(db, b.id, 'script').status, 'queued');
  assert.equal(regenerate(db, a.id, 'render').type, 'content.render');
  assert.equal(regenerate(db, a.id, 'qc').type, 'content.qc');
});

test('an unknown stage and an unknown video keep their own errors', () => {
  const db = freshDb();
  const v = item(db);
  assert.throws(() => regenerate(db, v.id, 'voice'), (e) => e.status === 422);
  assert.throws(() => regenerate(db, 'cnt_nope', 'script'), (e) => e.status === 404);
});
