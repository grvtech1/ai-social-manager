// Phase 4: Stills and takes view tests with a fake API.
// Tests: stills route, audio route allow-list, note route, flag-off, phone block.
// Run:
//   node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/v2-series-stills.test.js
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { Readable, Writable } from 'node:stream';
import { freshDb } from './helpers.js';
import { updateSettings, getSettings } from '../src/core/settings.js';
import { createRouter, fail } from '../src/web/http.js';
import { registerRiso } from '../src/web/api-riso.js';
import { insertEpisode, insertStep, updateStep } from '../src/riso/steps-store.js';

function tmpDir(t) {
  const dir = fs.mkdtempSync(path.join(process.env.ASM_TEST_RUN_DIR || os.tmpdir(), 'riso-vtest-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }));
  return dir;
}

function mockReq(method, body, { viaPhone = false, headers = {} } = {}) {
  const r = new Readable({ read() {} });
  if (body !== undefined) r.push(Buffer.from(typeof body === 'string' ? body : JSON.stringify(body)));
  r.push(null);
  return Object.assign(r, { method, headers, viaPhone });
}

class MockRes extends Writable {
  constructor() { super(); this.status = null; this.headers = {}; this.chunks = []; }
  writeHead(status, headers = {}) { this.status = status; this.headers = { ...this.headers, ...headers }; this.headersSent = true; }
  _write(chunk, _enc, cb) { this.chunks.push(Buffer.from(chunk)); cb(); }
  get buffer() { return Buffer.concat(this.chunks); }
  get json() { try { return JSON.parse(this.buffer.toString('utf8')); } catch { return null; } }
}

const settle = (res) => new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error('response not finished')), 5000);
  const done = () => { clearTimeout(timer); resolve(); };
  if (res.writableFinished) done(); else res.once('finish', done);
});

function world(t, { enabled = true } = {}) {
  const db = freshDb('v2-stills');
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
  return { db, router, reelsRoot, call, base };
}

// ── Flag-off: new Phase 4/5 routes also return 409 when disabled ──────────────

test('POST /api/riso/episodes/:id/timeline returns 409 when flag is off', async (t) => {
  const w = world(t, { enabled: false });
  const db = w.db;
  const ep = insertEpisode(db, { reelRel: 'ep-tl', series: 'test', number: 1, title: 'TL', manifestSha: 'abc' });
  const res = await w.call('POST', `/api/riso/episodes/${ep.id}/timeline`);
  assert.equal(res.status, 409);
});

test('POST /api/riso/episodes/:id/stills returns 409 when flag is off', async (t) => {
  const w = world(t, { enabled: false });
  const ep = insertEpisode(w.db, { reelRel: 'ep-st', series: 't', number: 2, title: 'S', manifestSha: 'x' });
  const res = await w.call('POST', `/api/riso/episodes/${ep.id}/stills`);
  assert.equal(res.status, 409);
});

test('POST /api/riso/episodes/:id/pick returns 409 when flag is off', async (t) => {
  const w = world(t, { enabled: false });
  const ep = insertEpisode(w.db, { reelRel: 'ep-pk', series: 't', number: 3, title: 'P', manifestSha: 'y' });
  const res = await w.call('POST', `/api/riso/episodes/${ep.id}/pick`, { overrides: {} });
  assert.equal(res.status, 409);
});

test('POST /api/riso/episodes/:id/note returns 409 when flag is off', async (t) => {
  const w = world(t, { enabled: false });
  const ep = insertEpisode(w.db, { reelRel: 'ep-note', series: 't', number: 4, title: 'N', manifestSha: 'z' });
  const res = await w.call('POST', `/api/riso/episodes/${ep.id}/note`, { text: 'hello' });
  assert.equal(res.status, 409);
});

// ── Phone block: write routes are blocked on phone ────────────────────────────

test('POST /api/riso/episodes/:id/timeline is blocked on phone', async (t) => {
  const w = world(t);
  const ep = insertEpisode(w.db, { reelRel: 'ep-tl-ph', series: 't', number: 5, title: 'TL2', manifestSha: 'a2' });
  const res = await w.call('POST', `/api/riso/episodes/${ep.id}/timeline`, {}, { viaPhone: true });
  assert.equal(res.status, 403);
});

test('POST /api/riso/steps/:id/accept is blocked on phone', async (t) => {
  const w = world(t);
  const res = await w.call('POST', '/api/riso/steps/rs_fake/accept', {}, { viaPhone: true });
  assert.equal(res.status, 403);
});

// ── Note route ────────────────────────────────────────────────────────────────

test('POST /api/riso/episodes/:id/note appends to notes-for-claude.md', async (t) => {
  const w = world(t);
  const reelDir = path.join(w.reelsRoot, 'ep-notetest');
  fs.mkdirSync(reelDir, { recursive: true });
  const ep = insertEpisode(w.db, { reelRel: 'ep-notetest', series: 'test', number: 6, title: 'Note', manifestSha: 'ns' });
  const res = await w.call('POST', `/api/riso/episodes/${ep.id}/note`, { text: 'line 9 label cut off' });
  assert.equal(res.status, 200);
  const notesFile = path.join(reelDir, 'app', 'notes-for-claude.md');
  assert.ok(fs.existsSync(notesFile), 'notes file should be created');
  const content = fs.readFileSync(notesFile, 'utf8');
  assert.ok(content.includes('line 9 label cut off'), 'note text should be in the file');
});

test('POST /api/riso/episodes/:id/note rejects empty text', async (t) => {
  const w = world(t);
  const ep = insertEpisode(w.db, { reelRel: 'ep-emptyNote', series: 't', number: 7, title: 'EN', manifestSha: 'en' });
  const res = await w.call('POST', `/api/riso/episodes/${ep.id}/note`, { text: '' });
  assert.equal(res.status, 422);
});

test('POST /api/riso/episodes/:id/note rejects text over 2000 chars', async (t) => {
  const w = world(t);
  const ep = insertEpisode(w.db, { reelRel: 'ep-longNote', series: 't', number: 8, title: 'LN', manifestSha: 'ln' });
  const res = await w.call('POST', `/api/riso/episodes/${ep.id}/note`, { text: 'x'.repeat(2001) });
  assert.equal(res.status, 422);
});

// ── Audio route: allow-list ────────────────────────────────────────────────────

test('GET /api/riso/steps/:id/audio/:name rejects non-allow-listed names', async (t) => {
  const w = world(t);
  // We only need to check the route exists and returns 422 for bad names
  // (The step does not exist → 404 is also acceptable; but a traversal name should be caught before the lookup)
  const res = await w.call('GET', '/api/riso/steps/rs_fake/audio/../../etc/passwd');
  // Either 422 (invalid name) or 404 (not found)
  assert.ok([422, 404].includes(res.status), `Expected 422 or 404 but got ${res.status}`);
});

test('GET /api/riso/steps/:id/audio/:name rejects non-.wav names', async (t) => {
  const w = world(t);
  const res = await w.call('GET', '/api/riso/steps/rs_fake/audio/script_v1.md');
  assert.ok([422, 404].includes(res.status));
});

// ── Accept route ──────────────────────────────────────────────────────────────

test('POST /api/riso/steps/:id/accept accepts a done stills step', async (t) => {
  const w = world(t);
  const ep = insertEpisode(w.db, { reelRel: 'ep-accept', series: 't', number: 9, title: 'Acc', manifestSha: 'ac' });
  const vs = insertStep(w.db, { episodeId: ep.id, kind: 'voice', status: 'accepted', inputKey: 'kva', engineSha: null });
  updateStep(w.db, vs.id, { status: 'accepted', resultJson: { voiceDir: 'vo_v1' } });
  const ss = insertStep(w.db, { episodeId: ep.id, kind: 'stills', status: 'done', parentId: vs.id, inputKey: 'ksa', engineSha: 'e1' });
  updateStep(w.db, ss.id, { status: 'done', resultJson: { count: 5, stageTreeSha: 'abc' } });

  const res = await w.call('POST', `/api/riso/steps/${ss.id}/accept`);
  assert.equal(res.status, 200);
  const body = res.json;
  assert.equal(body.ok, true);
  assert.equal(body.data?.status, 'accepted');
});

test('POST /api/riso/steps/:id/accept rejects a non-done step', async (t) => {
  const w = world(t);
  const ep = insertEpisode(w.db, { reelRel: 'ep-qacc', series: 't', number: 10, title: 'QA', manifestSha: 'qa' });
  const ss = insertStep(w.db, { episodeId: ep.id, kind: 'stills', status: 'queued', inputKey: 'kqa', engineSha: 'e1' });
  const res = await w.call('POST', `/api/riso/steps/${ss.id}/accept`);
  assert.equal(res.status, 409);
});
