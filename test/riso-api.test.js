// Phase 1: /api/riso routes — flag off → 409, laptop-only writes, session+CSRF guard.
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/riso-api.test.js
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

function tmpDir(t) {
  const dir = fs.mkdtempSync(path.join(process.env.ASM_TEST_RUN_DIR || os.tmpdir(), 'riso-api-'));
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
  const db = freshDb('riso-api');
  updateSettings(db, { risoReels: { enabled } }, 'test');
  const base = tmpDir(t);
  const reelsRoot = path.join(base, 'reels');
  fs.mkdirSync(reelsRoot, { recursive: true });
  const router = createRouter();
  registerRiso(router, { db, getSettings: () => getSettings(db) }, { _reelsRoot: reelsRoot });
  const call = async (method, url, body, extra = {}) => {
    const u = new URL(url, 'http://127.0.0.1:8787');
    const req = mockReq(method, body, extra);
    const res = new MockRes();
    const m = router.match(method, u.pathname);
    if (!m) { res.writeHead(404, {}); res.end('{"ok":false}'); await settle(res); return res; }
    try { await m.handler(req, res, m.params, u); } catch (err) { fail(res, err); }
    await settle(res);
    return res;
  };
  return { db, router, reelsRoot, call, setEnabled: (on) => updateSettings(db, { risoReels: { enabled: on } }, 'test') };
}

// ---- flag-off tests ----

test('GET /api/riso/status returns 409 when risoReels.enabled is false', async (t) => {
  const w = world(t, { enabled: false });
  const res = await w.call('GET', '/api/riso/status');
  assert.equal(res.status, 409);
  const body = res.json;
  assert.equal(body.ok, false);
  assert.ok(body.error?.message || body.message, 'should have an error message');
});

test('GET /api/riso/episodes returns 409 when flag is off', async (t) => {
  const w = world(t, { enabled: false });
  const res = await w.call('GET', '/api/riso/episodes');
  assert.equal(res.status, 409);
});

test('POST /api/riso/episodes returns 409 when flag is off', async (t) => {
  const w = world(t, { enabled: false });
  const res = await w.call('POST', '/api/riso/episodes', { reel: 'ai-moe-ep4' });
  assert.equal(res.status, 409);
});

// ---- phone/laptop tests ----

test('POST /api/riso/episodes is blocked on phone (laptop-only write)', async (t) => {
  const w = world(t, { enabled: true });
  const res = await w.call('POST', '/api/riso/episodes', { reel: 'ai-moe-ep4' }, { viaPhone: true });
  assert.equal(res.status, 403);
});

test('GET /api/riso/status is allowed on phone (read-only)', async (t) => {
  const w = world(t, { enabled: true });
  const res = await w.call('GET', '/api/riso/status', undefined, { viaPhone: true });
  // should not be 403 for a GET (read), status may be 200 or similar
  assert.notEqual(res.status, 403);
});

test('GET /api/riso/episodes is allowed on phone (read-only)', async (t) => {
  const w = world(t, { enabled: true });
  const res = await w.call('GET', '/api/riso/episodes', undefined, { viaPhone: true });
  assert.notEqual(res.status, 403);
});

// ---- enabled with valid reel ----

test('GET /api/riso/episodes returns empty list when no episodes registered', async (t) => {
  const w = world(t, { enabled: true });
  const res = await w.call('GET', '/api/riso/episodes');
  assert.equal(res.status, 200);
  const body = res.json;
  assert.ok(body.ok);
  assert.ok(Array.isArray(body.data?.episodes), 'episodes should be an array');
  assert.equal(body.data.episodes.length, 0);
});

test('GET /api/riso/status returns ok shape when enabled', async (t) => {
  const w = world(t, { enabled: true });
  const res = await w.call('GET', '/api/riso/status');
  assert.equal(res.status, 200);
  const body = res.json;
  assert.ok(body.ok);
  assert.equal(typeof body.data, 'object');
});

test('POST /api/riso/episodes returns 422 when reel folder does not exist', async (t) => {
  const w = world(t, { enabled: true });
  const res = await w.call('POST', '/api/riso/episodes', { reel: 'nonexistent-ep' });
  assert.equal(res.status, 422, `expected 422 got ${res.status}: ${res.buffer.toString()}`);
});

test('POST /api/riso/episodes returns 422 for a reel name with path traversal', async (t) => {
  const w = world(t, { enabled: true });
  const res = await w.call('POST', '/api/riso/episodes', { reel: '../escape' });
  assert.equal(res.status, 422);
});

test('GET /api/riso/episodes/:id returns 404 for unknown id', async (t) => {
  const w = world(t, { enabled: true });
  const res = await w.call('GET', '/api/riso/episodes/ep_unknown999');
  assert.equal(res.status, 404);
});

test('POST /api/riso/episodes registers a valid episode and GET retrieves it', async (t) => {
  const w = world(t, { enabled: true });
  // Create a reel folder with episode.json inside the reels root
  const reelDir = path.join(w.reelsRoot, 'ai-test-ep');
  fs.mkdirSync(reelDir, { recursive: true });
  const episodeJson = { series: 'AI andar se', number: 99, title: 'Test episode', slug: 'ai-test-ep', script: 'research/script.md', units: 'voice/units.json', stage: 'stage/episode.js', importDef: 'import/import_def.json', clips: 'import/clips.json' };
  fs.writeFileSync(path.join(reelDir, 'episode.json'), JSON.stringify(episodeJson));
  // Create the referenced files so readiness doesn't error
  fs.mkdirSync(path.join(reelDir, 'research'), { recursive: true });
  fs.writeFileSync(path.join(reelDir, 'research/script.md'), '1. Line one.\n');
  fs.mkdirSync(path.join(reelDir, 'voice'), { recursive: true });
  fs.writeFileSync(path.join(reelDir, 'voice/units.json'), JSON.stringify({ units: [{ id: 'u1', text: 'T' }] }));
  fs.mkdirSync(path.join(reelDir, 'stage'), { recursive: true });
  fs.writeFileSync(path.join(reelDir, 'stage/episode.js'), '// scene');
  fs.mkdirSync(path.join(reelDir, 'import'), { recursive: true });
  fs.writeFileSync(path.join(reelDir, 'import/import_def.json'), '{}');
  fs.writeFileSync(path.join(reelDir, 'import/clips.json'), '[]');

  const registerRes = await w.call('POST', '/api/riso/episodes', { reel: 'ai-test-ep' });
  assert.equal(registerRes.status, 200, `register failed: ${registerRes.buffer.toString()}`);
  const registerBody = registerRes.json;
  assert.ok(registerBody.ok);
  const id = registerBody.data?.episode?.id;
  assert.ok(id, 'registered episode must have an id');
  assert.ok(id.startsWith('ep_'), 'id must start with ep_');

  // GET by id
  const getRes = await w.call('GET', `/api/riso/episodes/${id}`);
  assert.equal(getRes.status, 200);
  const getBody = getRes.json;
  assert.ok(getBody.ok);
  assert.equal(getBody.data?.episode?.id, id);
  assert.equal(getBody.data?.episode?.reel_rel, 'ai-test-ep');
});

test('POST /api/riso/episodes returns 409 when reel already registered', async (t) => {
  const w = world(t, { enabled: true });
  const reelDir = path.join(w.reelsRoot, 'ai-dup-ep');
  fs.mkdirSync(path.join(reelDir, 'research'), { recursive: true });
  fs.mkdirSync(path.join(reelDir, 'voice'), { recursive: true });
  fs.mkdirSync(path.join(reelDir, 'stage'), { recursive: true });
  fs.mkdirSync(path.join(reelDir, 'import'), { recursive: true });
  const episodeJson = { series: 'AI andar se', number: 100, title: 'Dup', slug: 'ai-dup-ep', script: 'research/script.md', units: 'voice/units.json', stage: 'stage/episode.js', importDef: 'import/import_def.json', clips: 'import/clips.json' };
  fs.writeFileSync(path.join(reelDir, 'episode.json'), JSON.stringify(episodeJson));
  fs.writeFileSync(path.join(reelDir, 'research/script.md'), '1. Line.\n');
  fs.writeFileSync(path.join(reelDir, 'voice/units.json'), JSON.stringify({ units: [{ id: 'u1', text: 'T' }] }));
  fs.writeFileSync(path.join(reelDir, 'stage/episode.js'), '// s');
  fs.writeFileSync(path.join(reelDir, 'import/import_def.json'), '{}');
  fs.writeFileSync(path.join(reelDir, 'import/clips.json'), '[]');

  const r1 = await w.call('POST', '/api/riso/episodes', { reel: 'ai-dup-ep' });
  assert.equal(r1.status, 200, 'first register should succeed');
  const r2 = await w.call('POST', '/api/riso/episodes', { reel: 'ai-dup-ep' });
  assert.equal(r2.status, 409, 'second register of same reel should return 409');
});

// ---- Finding #1: GET /api/riso/episodes returns stage per episode ----

test('GET /api/riso/episodes returns stage and stageLabel on each registered episode', async (t) => {
  const w = world(t, { enabled: true });
  // Create a reel with all required files so readiness can derive a stage
  const reelDir = path.join(w.reelsRoot, 'ai-stage-ep');
  fs.mkdirSync(path.join(reelDir, 'research'), { recursive: true });
  fs.mkdirSync(path.join(reelDir, 'voice'), { recursive: true });
  fs.mkdirSync(path.join(reelDir, 'stage'), { recursive: true });
  fs.mkdirSync(path.join(reelDir, 'import'), { recursive: true });
  const ep = { series: 'AI andar se', number: 7, title: 'Stage test', slug: 'ai-stage-ep', script: 'research/script.md', units: 'voice/units.json', stage: 'stage/episode.js', importDef: 'import/import_def.json', clips: 'import/clips.json' };
  fs.writeFileSync(path.join(reelDir, 'episode.json'), JSON.stringify(ep));
  fs.writeFileSync(path.join(reelDir, 'research/script.md'), '1. Line one.\n');
  fs.writeFileSync(path.join(reelDir, 'voice/units.json'), JSON.stringify({ units: [{ id: 'u1', text: 'T' }] }));
  fs.writeFileSync(path.join(reelDir, 'stage/episode.js'), '// scene');
  fs.writeFileSync(path.join(reelDir, 'import/import_def.json'), '{}');
  fs.writeFileSync(path.join(reelDir, 'import/clips.json'), '[]');

  const registerRes = await w.call('POST', '/api/riso/episodes', { reel: 'ai-stage-ep' });
  assert.equal(registerRes.status, 200, `register failed: ${registerRes.buffer.toString()}`);

  const listRes = await w.call('GET', '/api/riso/episodes');
  assert.equal(listRes.status, 200);
  const body = listRes.json;
  assert.ok(body.ok);
  const episodes = body.data?.episodes;
  assert.ok(Array.isArray(episodes) && episodes.length >= 1, 'must have at least one episode');
  const ep1 = episodes.find((e) => e.reel_rel === 'ai-stage-ep');
  assert.ok(ep1, 'registered episode must appear in list');
  assert.ok(typeof ep1.stage === 'string', `episode must have a stage string, got: ${JSON.stringify(ep1.stage)}`);
  assert.ok(ep1.stage.length > 0, 'stage must not be empty');
  assert.ok(typeof ep1.stageLabel === 'string', `episode must have a stageLabel, got: ${JSON.stringify(ep1.stageLabel)}`);
});

// ---- Finding #4: GET /api/riso/status returns booleans not paths ----

test('GET /api/riso/status does not return absolute local paths', async (t) => {
  const w = world(t, { enabled: true });
  const res = await w.call('GET', '/api/riso/status');
  assert.equal(res.status, 200);
  const data = res.json.data;
  // Must return boolean fields, not raw path strings visible to the phone
  assert.ok('workDirSet' in data, 'status must have workDirSet boolean');
  assert.ok('reelsRootReady' in data, 'status must have reelsRootReady boolean');
  assert.equal(typeof data.workDirSet, 'boolean', 'workDirSet must be boolean');
  assert.equal(typeof data.reelsRootReady, 'boolean', 'reelsRootReady must be boolean');
  // Must NOT expose absolute paths
  assert.ok(!('risoWorkDir' in data), 'risoWorkDir absolute path must not be in status response');
  assert.ok(!('reelsRoot' in data), 'reelsRoot absolute path must not be in status response');
});

// ---- Finding #2a: GET /api/riso/episodes/:id readiness is null when root is unset ----

test('GET /api/riso/episodes/:id readiness is null when reels root is not configured', async (t) => {
  // Create a world without a reelsRoot override (root() returns null for unconfigured)
  const db = freshDb('riso-api-noroot');
  updateSettings(db, { risoReels: { enabled: true } }, 'test');
  const router = createRouter();
  // Do NOT pass _reelsRoot; this uses the real reelsProjectsRoot() which will be null/empty in test env
  registerRiso(router, { db, getSettings: () => getSettings(db) }, { _reelsRoot: '' });
  const call = async (method, url, body) => {
    const u = new URL(url, 'http://127.0.0.1:8787');
    const req = mockReq(method, body);
    const res = new MockRes();
    const m = router.match(method, u.pathname);
    if (!m) { res.writeHead(404, {}); res.end('{"ok":false}'); await settle(res); return res; }
    try { await m.handler(req, res, m.params, u); } catch (err) { fail(res, err); }
    await settle(res);
    return res;
  };
  // Insert an episode directly into db so we have an ID
  const { insertEpisode } = await import('../src/riso/steps-store.js');
  const ep = insertEpisode(db, { reelRel: 'ai-no-root', series: 'S', number: 1, title: 'T', manifestSha: 'abc' });

  const res = await call('GET', `/api/riso/episodes/${ep.id}`);
  assert.equal(res.status, 200);
  const body = res.json;
  assert.ok(body.ok);
  assert.equal(body.data?.readiness, null, `readiness should be null when root is unset, got: ${JSON.stringify(body.data?.readiness)}`);
});

// ---- Finding #2c: GET /api/riso/episodes/:id readiness is manifest_invalid for bad manifest ----

test('GET /api/riso/episodes/:id readiness shows manifest_invalid when episode.json fails validation', async (t) => {
  const w = world(t, { enabled: true });
  // Create reel folder with a valid episode.json to register
  const reelDir = path.join(w.reelsRoot, 'ai-bad-manifest');
  fs.mkdirSync(path.join(reelDir, 'research'), { recursive: true });
  fs.mkdirSync(path.join(reelDir, 'voice'), { recursive: true });
  fs.mkdirSync(path.join(reelDir, 'stage'), { recursive: true });
  fs.mkdirSync(path.join(reelDir, 'import'), { recursive: true });
  const goodEp = { series: 'AI andar se', number: 8, title: 'Bad manifest test', slug: 'ai-bad-manifest', script: 'research/script.md', units: 'voice/units.json', stage: 'stage/episode.js', importDef: 'import/import_def.json', clips: 'import/clips.json' };
  fs.writeFileSync(path.join(reelDir, 'episode.json'), JSON.stringify(goodEp));
  fs.writeFileSync(path.join(reelDir, 'research/script.md'), '1. Line.\n');
  fs.writeFileSync(path.join(reelDir, 'voice/units.json'), JSON.stringify({ units: [] }));
  fs.writeFileSync(path.join(reelDir, 'stage/episode.js'), '// scene');
  fs.writeFileSync(path.join(reelDir, 'import/import_def.json'), '{}');
  fs.writeFileSync(path.join(reelDir, 'import/clips.json'), '[]');

  const reg = await w.call('POST', '/api/riso/episodes', { reel: 'ai-bad-manifest' });
  assert.equal(reg.status, 200, `register failed: ${reg.buffer.toString()}`);
  const id = reg.json.data?.episode?.id;

  // Now corrupt the episode.json on disk with a path traversal (which the schema rejects)
  fs.writeFileSync(path.join(reelDir, 'episode.json'), JSON.stringify({ ...goodEp, script: '../../outside.md' }));

  const res = await w.call('GET', `/api/riso/episodes/${id}`);
  assert.equal(res.status, 200);
  const body = res.json;
  assert.ok(body.ok);
  const readiness = body.data?.readiness;
  assert.ok(readiness !== null && readiness !== undefined, 'readiness must be present');
  assert.equal(readiness.stage, 'manifest_invalid', `expected manifest_invalid stage, got: ${readiness.stage}`);
});
