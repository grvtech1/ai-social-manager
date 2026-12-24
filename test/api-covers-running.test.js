// POST /api/renders/:id/covers while covers are still being made: the same request gets the same job, a different one is refused
// (409) instead of being answered with the job that is already running.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { freshDb } from './helpers.js';
import { paths, ensureDataDirs } from '../src/config.js';
import { createContentItem } from '../src/content/store.js';
import { newId, nowIso } from '../src/core/util.js';
import { registerCovers } from '../src/web/api-covers.js';

function setup() {
  ensureDataDirs();
  const db = freshDb();
  const item = createContentItem(db, { title: 'Covers running', series: 'x', pillar: 'tutorial' });
  const renderId = newId('rnd');
  const dir = path.join(paths.media, item.id, renderId);
  fs.mkdirSync(dir, { recursive: true });
  db.run(`INSERT INTO renders (id, content_id, version_id, status, dir, video_path, tts_provider, created_at, finished_at) VALUES (?, ?, ?, 'succeeded', ?, ?, 'upload', ?, ?)`,
    renderId, item.id, newId('ver'), dir, path.join(dir, 'final.mp4'), nowIso(), nowIso());
  const handlers = {};
  registerCovers({ get: () => {}, put: () => {}, del: () => {}, post: (p, h) => { handlers[p] = h; } }, { db, getSettings: () => ({ imagePosts: {} }) });
  const post = (body) => new Promise((resolve, reject) => {
    const res = { writeHead: () => {}, end: (b) => resolve(JSON.parse(b)) };
    Promise.resolve(handlers['/api/renders/:id/covers'](Readable.from([Buffer.from(JSON.stringify(body))]), res, { id: renderId })).catch(reject);
  });
  return { db, post };
}

test('the same request while covers are being made is the same job; a different one is refused with a plain 409', async () => {
  const { db, post } = setup();
  const first = await post({ line: 'Words', badge: '1 FIX' });
  const again = await post({ line: 'Words', badge: '1 FIX' });
  assert.equal(again.data.id, first.data.id);
  await assert.rejects(() => post({ line: 'Words', badge: '2 FIX' }), (e) => e.status === 409 && /still being made/.test(e.message));
  await assert.rejects(() => post({ line: 'Other words', badge: '1 FIX' }), (e) => e.status === 409);
  assert.equal(db.all("SELECT id FROM jobs WHERE type = 'content.covers'").length, 1);
  db.close();
});

test('once the job is done a new request with other options starts a new job', async () => {
  const { db, post } = setup();
  const first = await post({ line: 'Words' });
  db.run("UPDATE jobs SET status = 'succeeded' WHERE id = ?", first.data.id);
  const next = await post({ line: 'Words', badge: '2 FIX' });
  assert.notEqual(next.data.id, first.data.id);
  db.close();
});
