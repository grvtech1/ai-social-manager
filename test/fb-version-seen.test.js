// UI3 D1c: the Facebook cut's OK is for the cut he watched. The Post screen sends the render id and the cut's madeAt it showed; another
// cut than that is refused (409). A request without them (the older screens) behaves as before. Synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { freshDb, settingsFor } from './helpers.js';
import { paths } from '../src/config.js';
import { newId, nowIso } from '../src/core/util.js';
import { FB_FILE } from '../src/media/fb-version.js';
import { fbVersionJob } from '../src/content/fb-version-job.js';
import { markFbVersionOk, registerFbVersion } from '../src/web/api-fb-version.js';

const MADE = '2026-12-22T09:00:00.000Z';

function setup(db, { madeAt = MADE } = {}) {
  const contentId = newId('cnt');
  const versionId = newId('ver');
  const renderId = newId('rnd');
  const dir = path.join(paths.data, `render-${renderId}`);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, FB_FILE), 'fake fb cut');
  fs.writeFileSync(path.join(dir, 'final.mp4'), 'fake video');
  const at = nowIso();
  db.run("INSERT INTO content_items (id, title, series, pillar, state, created_at, updated_at) VALUES (?, 'FB seen', 's', 'p', 'approved', ?, ?)", contentId, at, at);
  db.run("INSERT INTO content_versions (id, content_id, version_no, package_json, content_hash, created_by, created_at) VALUES (?, ?, 1, ?, 'h', 'test', ?)",
    versionId, contentId, JSON.stringify({ scenes: [{ id: 's1', role: 'hook', narration: 'One.' }], platforms: {} }), at);
  db.run('UPDATE content_items SET current_version_id = ? WHERE id = ?', versionId, contentId);
  const fbVersion = { file: FB_FILE, seconds: 60, needsReview: true, reviewedAt: null, ...(madeAt ? { madeAt } : {}) };
  db.run("INSERT INTO renders (id, content_id, version_id, status, dir, video_path, duration_s, tts_provider, timings_json, created_at, finished_at) VALUES (?, ?, ?, 'succeeded', ?, ?, 130, 'upload', ?, ?, ?)",
    renderId, contentId, versionId, dir, path.join(dir, 'final.mp4'), JSON.stringify({ scenes: [{ sceneId: 's1', start: 0, end: 130 }], fbVersion }), at, at);
  return { contentId, renderId };
}

const reviewedAt = (db, renderId) => JSON.parse(db.get('SELECT timings_json FROM renders WHERE id = ?', renderId).timings_json).fbVersion.reviewedAt;

test('the cut he watched is confirmed', () => {
  const db = freshDb();
  const { contentId, renderId } = setup(db);
  assert.equal(markFbVersionOk(db, contentId, { renderId, madeAt: MADE }).ok, true);
  assert.ok(reviewedAt(db, renderId));
});

test('a cut made again, or another render, is refused with 409 and stays unconfirmed', () => {
  for (const other of [{ madeAt: '2026-12-22T08:00:00.000Z' }, { madeAt: null }, { renderId: 'rnd_other' }]) {
    const db = freshDb();
    const { contentId, renderId } = setup(db);
    assert.throws(() => markFbVersionOk(db, contentId, { renderId, madeAt: MADE, ...other }), (err) => err.status === 409 && /made again/.test(err.message), JSON.stringify(other));
    assert.equal(reviewedAt(db, renderId), null);
  }
});

test('a cut recorded before madeAt existed: the screen sends null and it is confirmed', () => {
  const db = freshDb();
  const { contentId, renderId } = setup(db, { madeAt: null });
  assert.equal(markFbVersionOk(db, contentId, { renderId, madeAt: null }).ok, true);
});

test('a request without them behaves as before', () => {
  for (const seen of [undefined, {}]) {
    const db = freshDb();
    const { contentId } = setup(db);
    assert.equal(markFbVersionOk(db, contentId, seen).ok, true);
  }
});

test('the route passes what the screen sent', async () => {
  const db = freshDb();
  const { contentId, renderId } = setup(db);
  const routes = new Map();
  registerFbVersion({ post: (p, handler) => routes.set(p, handler), get: () => {} }, { db, getSettings: () => settingsFor(db) });
  const ok = routes.get('/api/content/:id/fb-version/ok');
  const call = (body) => ok(Object.assign(Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []), { headers: {} }), { writeHead() {}, end() {} }, { id: contentId });
  await assert.rejects(async () => call({ renderId, madeAt: 'older' }), (err) => err.status === 409);
  assert.equal(reviewedAt(db, renderId), null);
  await call(null);
  assert.ok(reviewedAt(db, renderId));
});

test('a cut the job makes is stamped with when it was made', async () => {
  const db = freshDb();
  const { renderId } = setup(db, { madeAt: null });
  const before = Date.now();
  await fbVersionJob({
    db, settings: settingsFor(db, { publishing: { platforms: ['youtube', 'instagram', 'facebook'] } }), renderId, manual: true,
    _makeFbVersion: async () => ({ file: FB_FILE, seconds: 60, sceneIds: ['s1'], dropped: [], droppedPoints: [] }),
  });
  const { fbVersion } = JSON.parse(db.get('SELECT timings_json FROM renders WHERE id = ?', renderId).timings_json);
  assert.ok(Date.parse(fbVersion.madeAt) >= before, fbVersion.madeAt);
});
