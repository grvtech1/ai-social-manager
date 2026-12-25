// "Not for me" only removes a story that is still waiting: one that already became a video stays chosen, so no second video can be made of it.
// The older screens only offer it on waiting (candidate) stories.
import { readStrong } from '../public/v5/features/ideas/ways-in.js';
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb } from './helpers.js';
import { dismissTopic } from '../src/research/collector.js';
import { produceFromTopic } from '../src/content/produce.js';
import { defaultSettings } from '../src/core/settings.js';

function insert(db, id) {
  db.run(`INSERT INTO topics (id, title, pillar, kind, status, score, origin, created_at, updated_at) VALUES (?, ?, 'tutorial', 'evergreen', 'candidate', 0.7, 'manual', ?, ?)`,
    id, `Parrot app ${id} reads menus aloud`, new Date().toISOString(), new Date().toISOString());
}
const status = (db, id) => db.get('SELECT status FROM topics WHERE id = ?', id).status;
const videos = (db, id) => db.get('SELECT COUNT(*) AS n FROM content_items WHERE topic_id = ?', id).n;

test('made first, "Not for me" after: the story stays chosen and a second press gives the same video', () => {
  const db = freshDb('review-made-then-drop');
  insert(db, 't1');
  const first = produceFromTopic(db, defaultSettings(), 't1');
  dismissTopic(db, 't1', 'Old news');
  assert.equal(status(db, 't1'), 'selected');
  const again = produceFromTopic(db, defaultSettings(), 't1');
  assert.equal(again.existing, true);
  assert.equal(again.item.id, first.item.id);
  assert.equal(videos(db, 't1'), 1);
});

test('"Not for me" first, made after (a second screen): one video, and the next press gives that one', () => {
  const db = freshDb('review-drop-then-made');
  insert(db, 't2');
  dismissTopic(db, 't2', 'Old news');
  assert.equal(status(db, 't2'), 'dismissed');
  produceFromTopic(db, defaultSettings(), 't2');
  assert.equal(produceFromTopic(db, defaultSettings(), 't2').existing, true);
  assert.equal(videos(db, 't2'), 1);
});

test('16: the number on Home leaves out what he kept for Later, as the board does', async () => {
  const api = async () => ({ strong: 3, ids: ['a', 'b', 'c'] });
  const kept = { getItem: () => JSON.stringify(['b', 'zz']), setItem: () => {}, removeItem: () => {} };
  assert.equal(await readStrong(api, kept), 2);
  assert.equal(await readStrong(api, null), 3);
});
