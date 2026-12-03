// Tests for POST /api/riso/episodes/:id/file route (Phase 2B)
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/riso-file-route.test.js
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable, Writable } from 'node:stream';
import { freshDb } from './helpers.js';
import { updateSettings, getSettings } from '../src/core/settings.js';
import { createRouter, fail } from '../src/web/http.js';
import { registerRiso } from '../src/web/api-riso.js';
import { insertEpisode } from '../src/riso/steps-store.js';
import { enqueue } from '../src/jobs/queue.js';

function tmpDir(t) {
  const dir = fs.mkdtempSync(path.join(process.env.ASM_TEST_RUN_DIR || os.tmpdir(), 'riso-route-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }));
  return dir;
}

function mockReq(method, body, { viaPhone = false } = {}) {
  const r = new Readable({ read() {} });
  if (body !== undefined) r.push(Buffer.from(typeof body === 'string' ? body : JSON.stringify(body)));
  r.push(null);
  return Object.assign(r, { method, headers: {}, viaPhone });
}

class MockRes extends Writable {
  constructor() { super(); this.status = null; this.headers = {}; this.chunks = []; }
  writeHead(status, headers = {}) { this.status = status; this.headers = headers; this.headersSent = true; }
  _write(chunk, _enc, cb) { this.chunks.push(Buffer.from(chunk)); cb(); }
  get buffer() { return Buffer.concat(this.chunks); }
  get json() { return JSON.parse(this.buffer.toString('utf8')); }
}

const settle = (res) => new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error('response not finished')), 5000);
  const done = () => { clearTimeout(timer); resolve(); };
  if (res.writableFinished) done(); else res.once('finish', done);
});

function world(t, { enabled = false } = {}) {
  const db = freshDb('riso-route');
  updateSettings(db, { risoReels: { enabled } }, 'test');
  const base = tmpDir(t);
  const reelsRoot = path.join(base, 'reels');
  fs.mkdirSync(reelsRoot, { recursive: true });
  const router = createRouter();
  // Inject a stub job enqueuer so tests don't need a real worker
  registerRiso(router, { db, getSettings: () => getSettings(db) }, { _reelsRoot: reelsRoot });

  const call = async (method, url, body, extra = {}) => {
    const u = new URL(url, 'http://127.0.0.1:8787');
    const req = mockReq(method, body, extra);
    const res = new MockRes();
    const m = router.match(method, u.pathname);
    if (!m) { res.writeHead(404, {}); res.end('{"ok":false,"error":{"message":"not found"}}'); await settle(res); return res; }
    try { await m.handler(req, res, m.params, u); } catch (err) { fail(res, err); }
    await settle(res);
    return res;
  };

  const registerEpisode = (reelRel = 'test-ep') => {
    return insertEpisode(db, { reelRel, series: 'Test', number: 1, title: 'Test', manifestSha: 'sha_test' });
  };

  return { db, router, reelsRoot, call, registerEpisode };
}

// ---- flag-off tests ----

test('POST .../file returns 409 when risoReels.enabled is false', async (t) => {
  const w = world(t, { enabled: false });
  const ep = w.registerEpisode();
  const res = await w.call('POST', `/api/riso/episodes/${ep.id}/file`, { mode: 'dry' });
  assert.equal(res.status, 409);
});

// ---- phone-block tests ----

test('POST .../file returns 403 on phone (write blocked)', async (t) => {
  const w = world(t, { enabled: true });
  const ep = w.registerEpisode();
  const res = await w.call('POST', `/api/riso/episodes/${ep.id}/file`, { mode: 'dry' }, { viaPhone: true });
  assert.equal(res.status, 403);
});

// ---- body validation ----

test('POST .../file returns 422 for empty body', async (t) => {
  const w = world(t, { enabled: true });
  const ep = w.registerEpisode();
  const res = await w.call('POST', `/api/riso/episodes/${ep.id}/file`, {});
  assert.equal(res.status, 422, `expected 422, got ${res.status}: ${res.buffer.toString()}`);
});

test('POST .../file returns 422 for invalid mode', async (t) => {
  const w = world(t, { enabled: true });
  const ep = w.registerEpisode();
  const res = await w.call('POST', `/api/riso/episodes/${ep.id}/file`, { mode: 'publish' });
  assert.equal(res.status, 422);
});

// ---- not found ----

test('POST .../file returns 404 for unknown episode id', async (t) => {
  const w = world(t, { enabled: true });
  const res = await w.call('POST', '/api/riso/episodes/ep_unknown999/file', { mode: 'dry' });
  assert.equal(res.status, 404);
});

// ---- happy path: job enqueued ----

test('POST .../file (dry) returns jobId for valid episode', async (t) => {
  const w = world(t, { enabled: true });
  const ep = w.registerEpisode();
  const res = await w.call('POST', `/api/riso/episodes/${ep.id}/file`, { mode: 'dry' });
  assert.equal(res.status, 200, `expected 200, got ${res.status}: ${res.buffer.toString()}`);
  const body = res.json;
  assert.ok(body.ok, 'response ok');
  assert.ok(body.data?.jobId, 'jobId present');
});

test('POST .../file (save) returns jobId for valid episode', async (t) => {
  const w = world(t, { enabled: true });
  const ep = w.registerEpisode();
  const res = await w.call('POST', `/api/riso/episodes/${ep.id}/file`, { mode: 'save' });
  assert.equal(res.status, 200, `expected 200, got ${res.status}: ${res.buffer.toString()}`);
  const body = res.json;
  assert.ok(body.ok);
  assert.ok(body.data?.jobId);
});

test('POST .../file enqueues riso.file job in the queue', async (t) => {
  const w = world(t, { enabled: true });
  const ep = w.registerEpisode();
  await w.call('POST', `/api/riso/episodes/${ep.id}/file`, { mode: 'dry' });

  const job = w.db.get("SELECT * FROM jobs WHERE type = 'riso.file' ORDER BY created_at DESC LIMIT 1");
  assert.ok(job, 'riso.file job in queue');
  const payload = JSON.parse(job.payload_json);
  assert.equal(payload.episodeId, ep.id);
  assert.equal(payload.mode, 'dry');
});
