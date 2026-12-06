// Workflow guard (6 Dec): a deploy stops the app. It must never land while a post is going out or is about to:
// he moved Ep.13 to 10:05 and the 3 posts went out while a release was waiting to deploy.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb } from './helpers.js';
import { deployBlockers } from '../src/ops/deploy-window.js';

const NOW = new Date('2026-12-06T04:00:00.000Z');
const at = (min) => new Date(NOW.getTime() + min * 60_000).toISOString();

function addPost(db, { state, scheduledAt = null, platform = 'youtube' }) {
  db.raw.exec('PRAGMA foreign_keys = OFF');
  const id = `post_t${Math.random().toString(36).slice(2)}`;
  const cols = db.raw.prepare('PRAGMA table_info(posts)').all();
  const row = { id, content_id: 'cnt_x', version_id: `ver_${id}`, platform, state, scheduled_at: scheduledAt, mode: 'publish', created_at: at(-600), updated_at: at(-600) };
  for (const c of cols) if (c.notnull && c.dflt_value === null && !(c.name in row)) row[c.name] = /INT|REAL/i.test(c.type) ? 0 : 'x';
  const names = Object.keys(row).filter((n) => cols.some((c) => c.name === n));
  db.raw.prepare(`INSERT INTO posts (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')})`).run(...names.map((n) => row[n]));
  db.raw.exec('PRAGMA foreign_keys = ON');
  return id;
}

test('nothing scheduled soon: no blockers', () => {
  const db = freshDb();
  addPost(db, { state: 'scheduled', scheduledAt: at(90) });
  addPost(db, { state: 'published', scheduledAt: at(-30) });
  assert.deepEqual(deployBlockers(db, { now: NOW }), []);
  db.close();
});

test('a post scheduled within 60 minutes, an overdue one, or one uploading blocks the deploy', () => {
  const db = freshDb();
  addPost(db, { state: 'scheduled', scheduledAt: at(45), platform: 'instagram' });
  addPost(db, { state: 'scheduled', scheduledAt: at(-5), platform: 'facebook' });
  addPost(db, { state: 'uploading', scheduledAt: at(-10), platform: 'youtube' });
  const blockers = deployBlockers(db, { now: NOW });
  assert.equal(blockers.length, 3, JSON.stringify(blockers));
  assert.ok(blockers.some((b) => /instagram.*in 45 min/.test(b)), blockers.join(' | '));
  assert.ok(blockers.some((b) => /facebook.*overdue/.test(b)), blockers.join(' | '));
  assert.ok(blockers.some((b) => /youtube.*uploading/.test(b)), blockers.join(' | '));
  db.close();
});

test('the window can be changed; a running publish job blocks too', () => {
  const db = freshDb();
  addPost(db, { state: 'scheduled', scheduledAt: at(45) });
  assert.deepEqual(deployBlockers(db, { now: NOW, windowMinutes: 30 }), []);
  db.run("INSERT INTO jobs (id, type, status, payload_json, idempotency_key, run_after, created_at, updated_at) VALUES ('job_t1', 'publish.post', 'running', '{}', 'k-t1', ?, ?, ?)", at(-1), at(-1), at(-1));
  const blockers = deployBlockers(db, { now: NOW, windowMinutes: 30 });
  assert.equal(blockers.length, 1);
  assert.match(blockers[0], /publish\.post.*running/);
  db.close();
});
