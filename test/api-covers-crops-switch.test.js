// P09 3c review (M5a): POST /api/renders/:id/covers takes `crops: true` only while the design tools switch
// (settings imagePosts.designTools) is on. With it off the key is ignored: the job's request is exactly today's.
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
import { COVER_LOOKS } from '../src/media/covers.js';

function setup(designTools) {
  ensureDataDirs();
  const db = freshDb();
  const item = createContentItem(db, { title: 'Crops switch', series: 'x', pillar: 'tutorial' });
  const renderId = newId('rnd');
  const dir = path.join(paths.media, item.id, renderId);
  fs.mkdirSync(dir, { recursive: true });
  db.run(
    `INSERT INTO renders (id, content_id, version_id, status, dir, video_path, tts_provider, created_at, finished_at) VALUES (?, ?, ?, 'succeeded', ?, ?, 'upload', ?, ?)`,
    renderId, item.id, newId('ver'), dir, path.join(dir, 'final.mp4'), nowIso(), nowIso(),
  );
  const handlers = {};
  const router = { get: () => {}, put: () => {}, del: () => {}, post: (p, h) => { handlers[p] = h; } };
  registerCovers(router, { db, getSettings: () => ({ imagePosts: { designTools } }) });
  return { db, renderId, post: (body) => new Promise((resolve, reject) => {
    const res = { writeHead: () => {}, end: (b) => resolve(JSON.parse(b)) };
    Promise.resolve(handlers['/api/renders/:id/covers'](Readable.from([Buffer.from(JSON.stringify(body))]), res, { id: renderId })).catch(reject);
  }) };
}
const queuedRequest = (db, answer) => JSON.parse(db.get('SELECT payload_json FROM jobs WHERE id = ?', answer.data.id).payload_json).request;
const LINE = { line: '12 *galtiyan* jo sab karte hain' };

test('guard (green before and after): no crops key is today\'s request, switch on or off', async () => {
  for (const on of [false, true]) {
    const { db, post } = setup(on);
    const request = queuedRequest(db, await post(LINE));
    assert.equal('crops' in request, false);
    assert.deepEqual([...request.looks], [...COVER_LOOKS]);
    assert.equal(request.frames, 3);
    db.close();
  }
});

test('crops: true with the switch OFF is ignored: the request is exactly the one without the key', async () => {
  const off = setup(false);
  const asked = queuedRequest(off.db, await off.post({ ...LINE, crops: true }));
  const plain = setup(false);
  assert.deepEqual(asked, queuedRequest(plain.db, await plain.post(LINE)));
  assert.equal('crops' in asked, false);
  off.db.close();
  plain.db.close();
});

test('crops: true with the switch ON makes a crops request: one look, one frame', async () => {
  const { db, post } = setup(true);
  const request = queuedRequest(db, await post({ ...LINE, crops: true }));
  assert.equal(request.crops, true);
  assert.deepEqual([request.looks, request.frames], [['bold'], 1]);
  db.close();
});
