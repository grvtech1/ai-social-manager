// Tests for src/web/api-screen.js — GET /api/assets/:id/screen,
// POST /api/assets/:id/screen/scan, POST /api/assets/:id/screen/items/:itemId
//
// We construct the router directly (same pattern as other unit-style API tests
// that don't spin up the full server).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { freshDb, settingsFor } from './helpers.js';
import { paths } from '../src/config.js';
import { newId, nowIso } from '../src/core/util.js';
import { withJobContext } from '../src/core/job-context.js';
import { createRouter, fail } from '../src/web/http.js';

// Job context needed for db.run inside handlers
function runInJob(fn) {
  const ctrl = new AbortController();
  let released = false;
  const scope = { signal: ctrl.signal, active: true, ownsLease: () => !released };
  const out = withJobContext(scope, fn);
  if (out && typeof out.then === 'function') return out.finally(() => { released = true; });
  released = true;
  return out;
}

// Minimal fake req/res for testing the router
function fakeReqRes({ method = 'GET', body = null } = {}) {
  let resolved;
  const res = {
    _status: null,
    _body: null,
    writeHead(status, headers) { this._status = status; this._headers = headers; },
    end(data) {
      this._body = data;
      resolved?.(this);
    },
    on() {},
  };
  const req = {
    method,
    headers: { 'content-type': 'application/json' },
    _body: body ? JSON.stringify(body) : null,
    on(evt, fn) {
      if (evt === 'data' && this._body) fn(Buffer.from(this._body));
      if (evt === 'end') fn();
    },
  };
  return { req, res };
}

function makeAsset(db, { kind = 'screen_recording', sha = 'abc123', metaScreen = null, contentId = null } = {}) {
  const id = newId('ast');
  const file = path.join(paths.uploads, `${id}.mp4`);
  fs.mkdirSync(paths.uploads, { recursive: true });
  fs.writeFileSync(file, 'fake video');
  db.run(
    "INSERT INTO assets (id, kind, path, sha256, origin, usage_rights, original_name, content_id, created_at) VALUES (?, ?, ?, ?, 'user_upload', 'owned', 'rec.mp4', ?, ?)",
    id, kind, file, sha, contentId, nowIso()
  );
  if (metaScreen) db.run('UPDATE assets SET meta_json = ? WHERE id = ?', JSON.stringify({ screen: metaScreen }), id);
  return db.get('SELECT * FROM assets WHERE id = ?', id);
}

async function buildRouter(db, settings) {
  const { registerScreen } = await import('../src/web/api-screen.js');
  const router = createRouter();
  const ctx = { db, getSettings: () => settings, log: { info: () => {}, warn: () => {} }, paths };
  registerScreen(router, ctx);
  return router;
}

async function handle(router, method, pathname, body = null) {
  return new Promise((resolve) => {
    const match = router.match(method, pathname);
    if (!match) {
      resolve({ _status: 404, _body: JSON.stringify({ ok: false, error: { code: 'not_found' } }) });
      return;
    }
    const { req, res } = fakeReqRes({ method, body });
    res.end = (data) => { res._body = data; resolve(res); };
    const onErr = (e) => { fail(res, e); resolve(res); };
    try {
      const result = match.handler(req, res, match.params);
      if (result && typeof result.then === 'function') result.then(() => {}, onErr);
    } catch (e) {
      onErr(e);
    }
  });
}

// ---- GET /api/assets/:id/screen -------------------------------------------

test('GET /screen returns state:none and null screen for unscanned asset', async () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const asset = runInJob(() => makeAsset(db));
  const router = await buildRouter(db, settings);
  const res = await runInJob(() => handle(router, 'GET', `/api/assets/${asset.id}/screen`));
  const body = JSON.parse(res._body);
  assert.equal(body.ok, true);
  assert.equal(body.data.state, 'none');
  assert.equal(body.data.screen, null);
  assert.equal(body.data.cleanUrl, null);
});

test('GET /screen returns no absolute paths in response', async () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const { optsHash, SCREEN_ANALYSIS_VERSION } = await import('../src/media/screen-analyze.js');
  const opts = optsHash(settings);
  const cleanFile = path.join(paths.uploads, `ast_x.clean-aaaa1111.mp4`);
  fs.mkdirSync(paths.uploads, { recursive: true });
  fs.writeFileSync(cleanFile, 'clean');
  const screen = {
    v: SCREEN_ANALYSIS_VERSION, sha: 'sha1', opts, at: nowIso(),
    video: { w: 1920, h: 1080, duration: 5, fps: 30 },
    privacy: { status: 'ok', frames: 2, items: [{ id: 'p1', kind: 'email', label: 'a•••@b.com', vk: 'vk_p1', t0: 0.5, t1: 2.0, keep: false, keys: [] }], blurs: [] },
    activity: [[0, 5, 'active']], camera: { score: 0.01, stabilized: false }, keep: [],
    clean: { file: cleanFile, sha: 'cleansha', blurred: 1, stabilized: false },
  };
  const asset = runInJob(() => makeAsset(db, { sha: 'sha1', metaScreen: screen }));
  const router = await buildRouter(db, settings);
  const res = await runInJob(() => handle(router, 'GET', `/api/assets/${asset.id}/screen`));
  const body = JSON.parse(res._body);
  assert.equal(body.ok, true);
  const serialised = JSON.stringify(body.data);
  // Absolute paths must not appear
  assert.ok(!serialised.includes(':\\'), 'no Windows absolute path in response');
  assert.ok(!serialised.includes(paths.data), 'no data dir in response');
  // cleanUrl should be a /files/ relative URL
  assert.ok(body.data.cleanUrl?.startsWith('/files/'), `cleanUrl should start with /files/: ${body.data.cleanUrl}`);
});

test('GET /screen: items shape includes id, kind, label, t0, t1, keep', async () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const { optsHash, SCREEN_ANALYSIS_VERSION } = await import('../src/media/screen-analyze.js');
  const opts = optsHash(settings);
  const screen = {
    v: SCREEN_ANALYSIS_VERSION, sha: 'sha1', opts, at: nowIso(),
    video: { w: 1920, h: 1080, duration: 5, fps: 30 },
    privacy: { status: 'ok', frames: 2, items: [{ id: 'p1', kind: 'email', label: 'a•••@b.com', vk: 'vk_p1', t0: 0.5, t1: 2.0, keep: false, keys: [] }], blurs: [] },
    activity: [[0, 5, 'active']], camera: { score: 0.01, stabilized: false }, keep: [], clean: null,
  };
  const asset = runInJob(() => makeAsset(db, { sha: 'sha1', metaScreen: screen }));
  const router = await buildRouter(db, settings);
  const res = await runInJob(() => handle(router, 'GET', `/api/assets/${asset.id}/screen`));
  const body = JSON.parse(res._body);
  const items = body.data.screen.privacy.items;
  assert.ok(Array.isArray(items));
  assert.equal(items[0].id, 'p1');
  assert.ok('label' in items[0], 'label present');
  assert.ok('t0' in items[0] && 't1' in items[0]);
  assert.ok('keep' in items[0]);
  // keys must NOT appear in the API response (per-frame boxes stay internal)
  assert.ok(!('keys' in items[0]), 'keys must not be exposed in API response');
  // blurs must NOT appear (internal detail)
  assert.ok(!('blurs' in (body.data.screen?.privacy ?? {})), 'blurs must not be exposed');
});

test('GET /screen returns 404 for a non-screen asset', async () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const asset = runInJob(() => makeAsset(db, { kind: 'presenter_video' }));
  const router = await buildRouter(db, settings);
  const res = await runInJob(() => handle(router, 'GET', `/api/assets/${asset.id}/screen`));
  assert.equal(res._status, 404);
});

// ---- POST /api/assets/:id/screen/scan --------------------------------------

test('POST /screen/scan enqueues screen.analyze with force:true', async () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const asset = runInJob(() => makeAsset(db));
  const router = await buildRouter(db, settings);
  const res = await runInJob(() => handle(router, 'POST', `/api/assets/${asset.id}/screen/scan`));
  const body = JSON.parse(res._body);
  assert.equal(body.ok, true);
  assert.equal(body.data.queued, true);
  assert.ok(body.data.jobId, 'jobId present');
  // Check the job was enqueued
  const job = db.get("SELECT * FROM jobs WHERE type = 'screen.analyze' AND payload_json LIKE ?", `%${asset.id}%`);
  assert.ok(job, 'screen.analyze job enqueued');
  const payload = JSON.parse(job.payload_json);
  assert.equal(payload.assetId, asset.id);
  assert.equal(payload.force, true);
  assert.equal(payload.rerender, true);
});

// ---- POST /api/assets/:id/screen/items/:itemId -----------------------------

test('POST /screen/items/:itemId validates itemId format', async () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const { optsHash, SCREEN_ANALYSIS_VERSION } = await import('../src/media/screen-analyze.js');
  const opts = optsHash(settings);
  const screen = {
    v: SCREEN_ANALYSIS_VERSION, sha: 'sha1', opts, at: nowIso(),
    privacy: { status: 'ok', frames: 2, items: [{ id: 'p1', kind: 'email', label: 'a•••@b.com', vk: 'vk_p1', t0: 0.5, t1: 2.0, keep: false, keys: [] }], blurs: [] },
    activity: [], camera: { score: 0, stabilized: false }, keep: [], clean: null,
  };
  const asset = runInJob(() => makeAsset(db, { sha: 'sha1', metaScreen: screen }));
  const router = await buildRouter(db, settings);

  // bad itemId format — invalid() returns 422 (app-wide pattern for validation failures)
  const bad = await runInJob(() => handle(router, 'POST', `/api/assets/${asset.id}/screen/items/notvalid`, { keep: true }));
  assert.equal(bad._status, 422);

  // unknown itemId
  const unknown = await runInJob(() => handle(router, 'POST', `/api/assets/${asset.id}/screen/items/p99`, { keep: true, at: screen.at }));
  assert.equal(unknown._status, 404);
});

test('POST /screen/items/:itemId with same keep value returns unchanged:true', async () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const { optsHash, SCREEN_ANALYSIS_VERSION } = await import('../src/media/screen-analyze.js');
  const opts = optsHash(settings);
  const screen = {
    v: SCREEN_ANALYSIS_VERSION, sha: 'sha1', opts, at: nowIso(),
    privacy: { status: 'ok', frames: 2, items: [{ id: 'p1', kind: 'email', label: 'a•••@b.com', vk: 'vk_p1', t0: 0.5, t1: 2.0, keep: false, keys: [] }], blurs: [] },
    activity: [], camera: { score: 0, stabilized: false }, keep: [], clean: null,
  };
  const asset = runInJob(() => makeAsset(db, { sha: 'sha1', metaScreen: screen }));
  const router = await buildRouter(db, settings);

  const res = await runInJob(() => handle(router, 'POST', `/api/assets/${asset.id}/screen/items/p1`, { keep: false, at: screen.at }));
  const body = JSON.parse(res._body);
  assert.equal(body.ok, true);
  assert.equal(body.data.unchanged, true);
});

test('POST /screen/items/:itemId with changed keep → saves and enqueues reblur', async () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const { optsHash, SCREEN_ANALYSIS_VERSION } = await import('../src/media/screen-analyze.js');
  const opts = optsHash(settings);
  const screen = {
    v: SCREEN_ANALYSIS_VERSION, sha: 'sha1', opts, at: nowIso(),
    privacy: { status: 'ok', frames: 2, items: [{ id: 'p1', kind: 'email', label: 'a•••@b.com', vk: 'vk_p1', t0: 0.5, t1: 2.0, keep: false, keys: [] }], blurs: [] },
    activity: [], camera: { score: 0, stabilized: false }, keep: [], clean: null,
  };
  const asset = runInJob(() => makeAsset(db, { sha: 'sha1', metaScreen: screen }));
  const router = await buildRouter(db, settings);

  // Change keep from false to true
  const res = await runInJob(() => handle(router, 'POST', `/api/assets/${asset.id}/screen/items/p1`, { keep: true, at: screen.at }));
  const body = JSON.parse(res._body);
  assert.equal(body.ok, true);
  assert.ok(!body.data.unchanged, 'should not be unchanged');
  assert.equal(body.data.queued, true);

  // The keep change should be saved in meta_json
  const updated = db.get('SELECT meta_json FROM assets WHERE id = ?', asset.id);
  const meta = JSON.parse(updated.meta_json);
  assert.ok(meta.screen.keep.some((k) => k.kind === 'email' && k.vk === 'vk_p1'), 'keep entry saved by its value key');
  assert.ok(!meta.screen.keep.some((k) => 'label' in k), 'never by its masked label');

  // A reblur job should be enqueued
  const job = db.get("SELECT * FROM jobs WHERE type = 'screen.analyze' AND payload_json LIKE ?", `%${asset.id}%`);
  assert.ok(job, 'screen.analyze job enqueued');
  const payload = JSON.parse(job.payload_json);
  assert.equal(payload.reblur, true);
});

test('POST /screen/items/:itemId: bad body → 400', async () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const { optsHash, SCREEN_ANALYSIS_VERSION } = await import('../src/media/screen-analyze.js');
  const opts = optsHash(settings);
  const screen = {
    v: SCREEN_ANALYSIS_VERSION, sha: 'sha1', opts, at: nowIso(),
    privacy: { status: 'ok', frames: 2, items: [{ id: 'p1', kind: 'email', label: 'a•••@b.com', vk: 'vk_p1', t0: 0.5, t1: 2.0, keep: false, keys: [] }], blurs: [] },
    activity: [], camera: { score: 0, stabilized: false }, keep: [], clean: null,
  };
  const asset = runInJob(() => makeAsset(db, { sha: 'sha1', metaScreen: screen }));
  const router = await buildRouter(db, settings);

  // keep is not boolean — invalid() returns 422
  const bad = await runInJob(() => handle(router, 'POST', `/api/assets/${asset.id}/screen/items/p1`, { keep: 'yes' }));
  assert.equal(bad._status, 422);
});
