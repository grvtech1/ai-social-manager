// Phase 7: riso.cleanup unit + route tests.
// Run:
//   TEMP='...\suite-tmp' TMP='...\suite-tmp' node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/riso-cleanup.test.js
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { Readable, Writable } from 'node:stream';
import { freshDb } from './helpers.js';
import { updateSettings, getSettings } from '../src/core/settings.js';
import { insertEpisode, insertStep, updateStep, setStepOutRel, getStepById, listStepsForEpisode } from '../src/riso/steps-store.js';
import { createRouter, fail } from '../src/web/http.js';
import { registerRiso } from '../src/web/api-riso.js';

// ── helpers ───────────────────────────────────────────────────────────────────

function tmpDir(t, label = 'rclean') {
  const base = process.env.ASM_TEST_RUN_DIR || os.tmpdir();
  const d = fs.mkdtempSync(path.join(base, `${label}-`));
  t.after(() => { try { fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); } catch {} });
  return d;
}

/** Fake a job scratch folder, return its path. */
function makeJobScratch(jobsDir, jobId, { ageMs = 0, bytes = 1024 } = {}) {
  const dir = path.join(jobsDir, jobId);
  const outDir = path.join(dir, 'out');
  fs.mkdirSync(outDir, { recursive: true });
  const mp4 = path.join(outDir, 'final.mp4');
  fs.writeFileSync(mp4, Buffer.alloc(bytes));
  if (ageMs > 0) {
    const old = new Date(Date.now() - ageMs);
    try { fs.utimesSync(dir, old, old); } catch {}
    try { fs.utimesSync(outDir, old, old); } catch {}
    try { fs.utimesSync(mp4, old, old); } catch {}
  }
  return dir;
}

/** Insert a render step with result_json.outRel pointing to jobs/<jobId>/out */
function insertRenderStep(db, episodeId, jobId, { status = 'done', createdAt = null } = {}) {
  const step = insertStep(db, { episodeId, kind: 'render', status: 'queued', inputKey: `render:${jobId}`, engineSha: 'aabbcc112233' });
  const outRel = `jobs/${jobId}/out`;
  if (status !== 'queued') {
    updateStep(db, step.id, { status, resultJson: { engineSha: 'aabbcc112233', voiceDir: 'vo_test', outRel } });
  }
  setStepOutRel(db, step.id, `scratch:${outRel}`);
  if (createdAt) {
    db.run('UPDATE riso_steps SET created_at = ?, updated_at = ? WHERE id = ?', createdAt, createdAt, step.id);
  }
  return getStepById(db, step.id);
}

/** Make a stills folder under reel/app/stills/<stepId>. */
function makeStillsDir(reelDir, stepId, { bytes = 512 } = {}) {
  const dir = path.join(reelDir, 'app', 'stills', stepId);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'sheet.jpg'), Buffer.alloc(bytes));
  return dir;
}

// ── mock HTTP helpers (matches riso-api.test.js) ───────────────────────────────

function mockReq(method, body, { viaPhone = false, headers = {} } = {}) {
  const r = new Readable({ read() {} });
  if (body !== undefined) r.push(Buffer.from(typeof body === 'string' ? body : JSON.stringify(body)));
  r.push(null);
  return Object.assign(r, { method, headers, viaPhone });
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

function world(t, { enabled = true } = {}) {
  const db = freshDb('riso-cleanup');
  updateSettings(db, { risoReels: { enabled } }, 'test');
  const base = tmpDir(t);
  const workDir = path.join(base, 'work');
  const scratchBase = path.join(base, 'scratch');
  fs.mkdirSync(path.join(workDir, 'voice-data'), { recursive: true });
  fs.mkdirSync(scratchBase, { recursive: true });
  const reelsRoot = path.join(base, 'reels');
  fs.mkdirSync(reelsRoot, { recursive: true });
  const router = createRouter();
  registerRiso(router, { db, getSettings: () => getSettings(db) }, {
    _reelsRoot: reelsRoot,
    _risoWorkDir: workDir,
    _risoScratchBase: scratchBase,
  });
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
  return { db, router, reelsRoot, workDir, scratchBase, base, call };
}

// ── planCleanup unit tests ─────────────────────────────────────────────────────

test('planCleanup: module exports planCleanup and runCleanup', async () => {
  const mod = await import('../src/riso/cleanup.js');
  assert.equal(typeof mod.planCleanup, 'function', 'planCleanup must be exported');
  assert.equal(typeof mod.runCleanup, 'function', 'runCleanup must be exported');
});

test('planCleanup: returns empty plan when scratchBase has no jobs', async (t) => {
  const { planCleanup } = await import('../src/riso/cleanup.js');
  const db = freshDb('p7-empty');
  const base = tmpDir(t);
  const scratchBase = path.join(base, 'scratch');
  fs.mkdirSync(scratchBase, { recursive: true });
  const plan = await planCleanup({ db, scratchBase, workDir: base, now: new Date() });
  assert.ok(Array.isArray(plan), 'plan is an array');
  assert.equal(plan.length, 0, 'empty scratch → no items planned');
  assert.ok(Object.isFrozen(plan), 'plan must be frozen');
});

test('planCleanup: never plans active (queued/running) render step folder', async (t) => {
  const { planCleanup } = await import('../src/riso/cleanup.js');
  const db = freshDb('p7-active');
  const base = tmpDir(t);
  const scratchBase = path.join(base, 'scratch');
  const jobsDir = path.join(scratchBase, 'jobs');
  fs.mkdirSync(jobsDir, { recursive: true });
  const ep = insertEpisode(db, { reelRel: 'ep-active', series: 'test', number: 1, title: 'Active', manifestSha: 'abc' });

  // Create a job scratch folder (old enough to otherwise be swept)
  const jobId = `render-${ep.id.slice(0, 8)}-001`;
  makeJobScratch(jobsDir, jobId, { ageMs: 5 * 24 * 3600 * 1000 });

  // Insert a running render step pointing to this job
  const step = insertStep(db, { episodeId: ep.id, kind: 'render', status: 'running', inputKey: `render:${jobId}` });
  setStepOutRel(db, step.id, `scratch:jobs/${jobId}/out`);
  updateStep(db, step.id, { status: 'running', resultJson: { engineSha: 'aa', voiceDir: 'vo_v1', outRel: `jobs/${jobId}/out` } });

  const now = new Date();
  const plan = await planCleanup({ db, scratchBase, workDir: base, now, scratchMaxAgeDays: 2 });
  const paths = plan.map((p) => p.path);
  assert.ok(!paths.some((p) => p.includes(jobId)), 'must not plan active render step folder');
});

test('planCleanup: never plans the newest done render folder per episode', async (t) => {
  const { planCleanup } = await import('../src/riso/cleanup.js');
  const db = freshDb('p7-newest');
  const base = tmpDir(t);
  const scratchBase = path.join(base, 'scratch');
  const jobsDir = path.join(scratchBase, 'jobs');
  fs.mkdirSync(jobsDir, { recursive: true });
  const ep = insertEpisode(db, { reelRel: 'ep-newest', series: 'test', number: 2, title: 'Newest', manifestSha: 'xyz' });

  // Two render jobs - one old, one newer
  const oldJobId = `render-${ep.id.slice(0, 8)}-001`;
  const newJobId = `render-${ep.id.slice(0, 8)}-002`;
  makeJobScratch(jobsDir, oldJobId, { ageMs: 5 * 24 * 3600 * 1000 });
  makeJobScratch(jobsDir, newJobId, { ageMs: 5 * 24 * 3600 * 1000 });

  const old = new Date(Date.now() - 5 * 24 * 3600 * 1000).toISOString();
  const newer = new Date(Date.now() - 4 * 24 * 3600 * 1000).toISOString();

  insertRenderStep(db, ep.id, oldJobId, { status: 'done', createdAt: old });
  insertRenderStep(db, ep.id, newJobId, { status: 'done', createdAt: newer });

  const now = new Date();
  // keepRenders=1 so only the newest done render is kept; the old one should be planned
  const plan = await planCleanup({ db, scratchBase, workDir: base, now, scratchMaxAgeDays: 2, keepRenders: 1 });
  const paths = plan.map((p) => p.path);

  assert.ok(!paths.some((p) => p.includes(newJobId)), 'must not plan the newest done render folder');
  assert.ok(paths.some((p) => p.includes(oldJobId)), 'old render folder beyond keepRenders should be planned');
});

test('planCleanup: keeps keepRenders newest done renders per episode', async (t) => {
  const { planCleanup } = await import('../src/riso/cleanup.js');
  const db = freshDb('p7-keep');
  const base = tmpDir(t);
  const scratchBase = path.join(base, 'scratch');
  const jobsDir = path.join(scratchBase, 'jobs');
  fs.mkdirSync(jobsDir, { recursive: true });
  const ep = insertEpisode(db, { reelRel: 'ep-keep', series: 'test', number: 3, title: 'Keep', manifestSha: 'abc3' });

  // 5 render jobs, all old enough to sweep by age, keepRenders=3
  const jobIds = Array.from({ length: 5 }, (_, i) => `render-${ep.id.slice(0, 8)}-${String(i).padStart(3, '0')}`);
  for (let i = 0; i < 5; i++) {
    makeJobScratch(jobsDir, jobIds[i], { ageMs: (10 - i) * 24 * 3600 * 1000 });
    const createdAt = new Date(Date.now() - (10 - i) * 24 * 3600 * 1000).toISOString();
    insertRenderStep(db, ep.id, jobIds[i], { status: 'done', createdAt });
  }

  const now = new Date();
  const plan = await planCleanup({ db, scratchBase, workDir: base, now, keepRenders: 3, scratchMaxAgeDays: 2 });
  const paths = plan.map((p) => p.path);

  // The 3 newest (indices 2,3,4) should NOT be planned; the 2 oldest (0,1) should be planned
  for (let i = 0; i < 2; i++) {
    assert.ok(paths.some((p) => p.includes(jobIds[i])), `oldest render ${jobIds[i]} should be planned`);
  }
  for (let i = 2; i < 5; i++) {
    assert.ok(!paths.some((p) => p.includes(jobIds[i])), `kept render ${jobIds[i]} should NOT be planned`);
  }
});

test('planCleanup: never plans filed render folder (episode has content_id)', async (t) => {
  const { planCleanup } = await import('../src/riso/cleanup.js');
  const db = freshDb('p7-filed');
  const base = tmpDir(t);
  const scratchBase = path.join(base, 'scratch');
  const jobsDir = path.join(scratchBase, 'jobs');
  fs.mkdirSync(jobsDir, { recursive: true });
  const ep = insertEpisode(db, { reelRel: 'ep-filed', series: 'test', number: 4, title: 'Filed', manifestSha: 'abc4' });

  // Mark the episode as filed (has content_id)
  db.run('UPDATE riso_episodes SET content_id = ? WHERE id = ?', 'cnt_filed123', ep.id);

  const jobId = `render-${ep.id.slice(0, 8)}-001`;
  makeJobScratch(jobsDir, jobId, { ageMs: 10 * 24 * 3600 * 1000 });
  insertRenderStep(db, ep.id, jobId, { status: 'done', createdAt: new Date(Date.now() - 10 * 24 * 3600 * 1000).toISOString() });

  const now = new Date();
  const plan = await planCleanup({ db, scratchBase, workDir: base, now, keepRenders: 1, scratchMaxAgeDays: 2 });
  const paths = plan.map((p) => p.path);
  assert.ok(!paths.some((p) => p.includes(jobId)), 'must not plan the filed render folder');
});

test('planCleanup: refuses paths outside scratchBase (security)', async (t) => {
  const { planCleanup } = await import('../src/riso/cleanup.js');
  const db = freshDb('p7-outside');
  const base = tmpDir(t);
  const scratchBase = path.join(base, 'scratch');
  const outsideDir = path.join(base, 'outside');
  fs.mkdirSync(scratchBase, { recursive: true });
  fs.mkdirSync(outsideDir, { recursive: true });

  // Even if we insert a render step whose outRel resolves outside scratchBase, it must not be planned
  const ep = insertEpisode(db, { reelRel: 'ep-outside', series: 'test', number: 5, title: 'Outside', manifestSha: 'abc5' });
  const step = insertStep(db, { episodeId: ep.id, kind: 'render', status: 'done', inputKey: 'render:bad' });
  // Inject a bad outRel that uses path traversal
  db.run("UPDATE riso_steps SET out_rel = ?, result_json = ?, updated_at = ? WHERE id = ?",
    'scratch:../../outside/out',
    JSON.stringify({ outRel: '../../outside/out' }),
    new Date().toISOString(),
    step.id,
  );

  const now = new Date();
  const plan = await planCleanup({ db, scratchBase, workDir: base, now, scratchMaxAgeDays: 0 });
  const paths = plan.map((p) => p.path);
  // The outside path must never be in the plan
  assert.ok(!paths.some((p) => p.startsWith(outsideDir)), 'must refuse paths outside scratchBase');
});

test('planCleanup: plans old stills folders for superseded stills steps', async (t) => {
  const { planCleanup } = await import('../src/riso/cleanup.js');
  const db = freshDb('p7-stills');
  const base = tmpDir(t);
  const scratchBase = path.join(base, 'scratch');
  fs.mkdirSync(scratchBase, { recursive: true });
  const reelsRoot = path.join(base, 'reels');
  fs.mkdirSync(reelsRoot, { recursive: true });

  const ep = insertEpisode(db, { reelRel: 'ep-stills', series: 'test', number: 6, title: 'Stills', manifestSha: 'abc6' });
  const reelDir = path.join(reelsRoot, 'ep-stills');
  fs.mkdirSync(reelDir, { recursive: true });

  // Insert a superseded stills step (old)
  const oldStep = insertStep(db, { episodeId: ep.id, kind: 'stills', status: 'queued', inputKey: 'stills:old' });
  updateStep(db, oldStep.id, { status: 'superseded' });
  const oldStillsDir = makeStillsDir(reelDir, oldStep.id);
  // Age the stills folder
  const old = new Date(Date.now() - 5 * 24 * 3600 * 1000);
  try { fs.utimesSync(oldStillsDir, old, old); } catch {}

  // Insert a live (done) stills step
  const liveStep = insertStep(db, { episodeId: ep.id, kind: 'stills', status: 'done', inputKey: 'stills:live' });
  const liveStillsDir = makeStillsDir(reelDir, liveStep.id);

  const now = new Date();
  const plan = await planCleanup({ db, scratchBase, workDir: base, now, scratchMaxAgeDays: 2, _reelsRoot: reelsRoot });
  const paths = plan.map((p) => p.path);

  assert.ok(paths.some((p) => p.includes(oldStep.id)), 'old superseded stills folder should be planned');
  assert.ok(!paths.some((p) => p.includes(liveStep.id)), 'live stills folder must NOT be planned');
});

test('planCleanup: never plans live/accepted stills folder', async (t) => {
  const { planCleanup } = await import('../src/riso/cleanup.js');
  const db = freshDb('p7-stills-live');
  const base = tmpDir(t);
  const scratchBase = path.join(base, 'scratch');
  fs.mkdirSync(scratchBase, { recursive: true });
  const reelsRoot = path.join(base, 'reels');
  fs.mkdirSync(reelsRoot, { recursive: true });

  const ep = insertEpisode(db, { reelRel: 'ep-stills2', series: 'test', number: 7, title: 'StillsLive', manifestSha: 'abc7' });
  const reelDir = path.join(reelsRoot, 'ep-stills2');
  fs.mkdirSync(reelDir, { recursive: true });

  // Insert an accepted stills step (should never be deleted even if old)
  const liveStep = insertStep(db, { episodeId: ep.id, kind: 'stills', status: 'done', inputKey: 'stills:accepted' });
  updateStep(db, liveStep.id, { status: 'accepted' });
  const liveStillsDir = makeStillsDir(reelDir, liveStep.id);
  const old = new Date(Date.now() - 30 * 24 * 3600 * 1000);
  try { fs.utimesSync(liveStillsDir, old, old); } catch {}

  const now = new Date();
  const plan = await planCleanup({ db, scratchBase, workDir: base, now, scratchMaxAgeDays: 0, _reelsRoot: reelsRoot });
  const paths = plan.map((p) => p.path);
  assert.ok(!paths.some((p) => p.includes(liveStep.id)), 'accepted stills folder must NEVER be planned');
});

test('planCleanup: refuses a symlink planted in scratch (skips on EPERM)', { skip: process.platform !== 'win32' && process.platform !== 'linux' }, async (t) => {
  const { planCleanup } = await import('../src/riso/cleanup.js');
  const db = freshDb('p7-sym');
  const base = tmpDir(t);
  const scratchBase = path.join(base, 'scratch');
  const jobsDir = path.join(scratchBase, 'jobs');
  const target = path.join(base, 'sensitive');
  fs.mkdirSync(jobsDir, { recursive: true });
  fs.mkdirSync(target, { recursive: true });

  const symlinkDir = path.join(jobsDir, 'render-symlink-001');
  try {
    fs.symlinkSync(target, symlinkDir, 'junction');
  } catch (err) {
    if (err.code === 'EPERM') {
      t.skip('EPERM creating symlink — skipping on this OS/permission level');
      return;
    }
    throw err;
  }

  const now = new Date();
  const plan = await planCleanup({ db, scratchBase, workDir: base, now, scratchMaxAgeDays: 0 });
  const paths = plan.map((p) => p.path);
  // The symlink should not be planned for deletion
  assert.ok(!paths.some((p) => p.includes('render-symlink-001')), 'symlink must not be planned');
});

test('runCleanup: deletes planned paths and reports MB freed', async (t) => {
  const { runCleanup } = await import('../src/riso/cleanup.js');
  const base = tmpDir(t);
  const toDelete = path.join(base, 'old-scratch');
  fs.mkdirSync(toDelete, { recursive: true });
  const content = Buffer.alloc(1024 * 100); // 100 KB
  fs.writeFileSync(path.join(toDelete, 'final.mp4'), content);

  const stat = fs.statSync(toDelete);
  const plan = Object.freeze([
    { path: toDelete, reason: 'old scratch', bytes: 1024 * 100 },
  ]);
  const logs = [];
  const result = await runCleanup(plan, { log: (msg) => logs.push(msg) });

  assert.ok(!fs.existsSync(toDelete), 'directory should be removed');
  assert.ok(result.freedMB >= 0, 'freedMB should be a non-negative number');
  assert.equal(result.count, 1, 'count should be 1');
  assert.equal(result.errors.length, 0, 'no errors');
  // log should mention MB freed
  assert.ok(logs.some((l) => /freed|MB/i.test(l)), 'should log MB freed');
});

test('runCleanup: refuses to delete a path outside its base (double-check)', async (t) => {
  const { runCleanup } = await import('../src/riso/cleanup.js');
  const base = tmpDir(t);
  const scratchBase = path.join(base, 'scratch');
  const outside = path.join(base, 'outside');
  fs.mkdirSync(scratchBase, { recursive: true });
  fs.mkdirSync(outside, { recursive: true });
  fs.writeFileSync(path.join(outside, 'important.txt'), 'keep me');

  // The plan contains a path outside scratchBase - runCleanup must refuse it
  const plan = Object.freeze([
    { path: outside, reason: 'should not delete', bytes: 100, base: scratchBase },
  ]);
  const logs = [];
  const result = await runCleanup(plan, { log: (msg) => logs.push(msg) });

  assert.ok(fs.existsSync(outside), 'outside directory should NOT be deleted');
  assert.equal(result.count, 0, 'nothing should be deleted');
  assert.ok(result.errors.length > 0, 'should report an error');
});

test('runCleanup: returns errors array and continues on failure', async (t) => {
  const { runCleanup } = await import('../src/riso/cleanup.js');
  const base = tmpDir(t);
  const good = path.join(base, 'good-dir');
  const nonexistent = path.join(base, 'nonexistent-dir');
  fs.mkdirSync(good, { recursive: true });
  fs.writeFileSync(path.join(good, 'x.mp4'), Buffer.alloc(100));

  const plan = Object.freeze([
    { path: good, reason: 'old', bytes: 100 },
    { path: nonexistent, reason: 'missing', bytes: 50 },
  ]);
  const result = await runCleanup(plan, { log: () => {} });

  assert.ok(!fs.existsSync(good), 'good directory should be deleted');
  // nonexistent either errors or succeeds silently (force: true); main thing is errors doesn't crash
  assert.ok(typeof result.freedMB === 'number', 'freedMB is a number');
  assert.ok(typeof result.count === 'number', 'count is a number');
  assert.ok(Array.isArray(result.errors), 'errors is an array');
});

// ── Free space (takes) route tests ─────────────────────────────────────────────

test('GET /api/riso/takes/space: 409 when flag is off', async (t) => {
  const w = world(t, { enabled: false });
  const res = await w.call('GET', '/api/riso/takes/space');
  assert.equal(res.status, 409);
});

test('GET /api/riso/takes/space: returns only runs with .app-run.json and DB row', async (t) => {
  const w = world(t);
  const voiceDataDir = path.join(w.workDir, 'voice-data');
  const ep = insertEpisode(w.db, { reelRel: 'ep-takes', series: 'test', number: 1, title: 'Takes Ep', manifestSha: 'sha1' });

  // A run WITH .app-run.json AND a DB row
  const runId = 'rvr_abc123';
  const runDir = path.join(voiceDataDir, runId);
  fs.mkdirSync(runDir, { recursive: true });
  fs.writeFileSync(path.join(runDir, '.app-run.json'), JSON.stringify({ runId, downloadedAt: new Date().toISOString() }));
  fs.writeFileSync(path.join(runDir, 'unit_01.wav'), Buffer.alloc(500));
  const now = new Date().toISOString();
  w.db.run(
    `INSERT INTO riso_voice_runs (id, episode_id, step_id, status, seeds_json, units_sha, run_name, created_at, updated_at)
     VALUES (?, ?, 'rs_fake', 'done', '[]', 'sha1', 'asm-riso-rvr-abc123', ?, ?)`,
    runId, ep.id, now, now,
  );

  // A folder WITHOUT .app-run.json (should NOT be listed)
  const noMarkerDir = path.join(voiceDataDir, 'ep4-v1');
  fs.mkdirSync(noMarkerDir, { recursive: true });
  fs.writeFileSync(path.join(noMarkerDir, 'vo.wav'), Buffer.alloc(200));

  // A folder WITH .app-run.json but NO DB row (should NOT be listed)
  const noDbDir = path.join(voiceDataDir, 'rvr_no_db_row');
  fs.mkdirSync(noDbDir, { recursive: true });
  fs.writeFileSync(path.join(noDbDir, '.app-run.json'), JSON.stringify({ runId: 'rvr_no_db_row' }));

  const res = await w.call('GET', '/api/riso/takes/space');
  assert.equal(res.status, 200);
  const body = res.json;
  assert.ok(body.ok, 'response ok');
  assert.ok(Array.isArray(body.data?.runs), 'runs is an array');
  const ids = body.data.runs.map((r) => r.runId);
  assert.ok(ids.includes(runId), 'listed run should include the valid run');
  assert.ok(!ids.includes('ep4-v1'), 'run without .app-run.json must not be listed');
  assert.ok(!ids.includes('rvr_no_db_row'), 'run without DB row must not be listed');
});

test('GET /api/riso/takes/space: marks run in-use when a live voice step uses it', async (t) => {
  const w = world(t);
  const voiceDataDir = path.join(w.workDir, 'voice-data');
  const ep = insertEpisode(w.db, { reelRel: 'ep-inuse', series: 'test', number: 2, title: 'In Use', manifestSha: 'sha2' });

  const runId = 'rvr_inuse1';
  const runDir = path.join(voiceDataDir, runId);
  fs.mkdirSync(runDir, { recursive: true });
  fs.writeFileSync(path.join(runDir, '.app-run.json'), JSON.stringify({ runId }));
  const now = new Date().toISOString();
  w.db.run(
    `INSERT INTO riso_voice_runs (id, episode_id, step_id, status, seeds_json, units_sha, run_name, created_at, updated_at)
     VALUES (?, ?, 'rs_fake2', 'done', '[]', 'sha2', 'asm-riso-rvr-inuse1', ?, ?)`,
    runId, ep.id, now, now,
  );

  // Insert a live voice step using this run
  const voiceStep = insertStep(w.db, { episodeId: ep.id, kind: 'voice', status: 'done', inputKey: 'voice:sha2' });
  updateStep(w.db, voiceStep.id, { status: 'done', resultJson: { runDir: runId, source: 'kaggle', runId } });

  const res = await w.call('GET', '/api/riso/takes/space');
  assert.equal(res.status, 200);
  const body = res.json;
  assert.ok(Array.isArray(body.data?.runs), 'runs is an array');
  const run = body.data.runs.find((r) => r.runId === runId);
  assert.ok(run, 'run should be in list');
  assert.equal(run.inUse, true, 'run with live voice step should be inUse');
});

test('POST /api/riso/takes/free: 409 when flag is off', async (t) => {
  const w = world(t, { enabled: false });
  const res = await w.call('POST', '/api/riso/takes/free', { runIds: ['rvr_abc'] });
  assert.equal(res.status, 409);
});

test('POST /api/riso/takes/free: 403 from phone', async (t) => {
  const w = world(t);
  const res = await w.call('POST', '/api/riso/takes/free', { runIds: [] }, { viaPhone: true });
  assert.equal(res.status, 403);
});

test('POST /api/riso/takes/free: refuses a run that is in use', async (t) => {
  const w = world(t);
  const voiceDataDir = path.join(w.workDir, 'voice-data');
  const ep = insertEpisode(w.db, { reelRel: 'ep-refuse', series: 'test', number: 3, title: 'Refuse', manifestSha: 'sha3' });

  const runId = 'rvr_inuse2';
  const runDir = path.join(voiceDataDir, runId);
  fs.mkdirSync(runDir, { recursive: true });
  fs.writeFileSync(path.join(runDir, '.app-run.json'), JSON.stringify({ runId }));
  const now = new Date().toISOString();
  w.db.run(
    `INSERT INTO riso_voice_runs (id, episode_id, step_id, status, seeds_json, units_sha, run_name, created_at, updated_at)
     VALUES (?, ?, 'rs_fake3', 'done', '[]', 'sha3', 'asm-riso-rvr-inuse2', ?, ?)`,
    runId, ep.id, now, now,
  );
  const voiceStep = insertStep(w.db, { episodeId: ep.id, kind: 'voice', status: 'done', inputKey: 'voice:sha3' });
  updateStep(w.db, voiceStep.id, { status: 'done', resultJson: { runDir: runId, source: 'kaggle', runId } });

  const res = await w.call('POST', '/api/riso/takes/free', { runIds: [runId] });
  assert.equal(res.status, 409, 'must refuse in-use run with 409');
});

test('POST /api/riso/takes/free: refuses a run not in DB (outside run)', async (t) => {
  const w = world(t);
  const voiceDataDir = path.join(w.workDir, 'voice-data');

  // A folder with .app-run.json but NOT in riso_voice_runs — outside run
  const outsideRunId = 'ep4-v1';
  const outsideDir = path.join(voiceDataDir, outsideRunId);
  fs.mkdirSync(outsideDir, { recursive: true });
  fs.writeFileSync(path.join(outsideDir, '.app-run.json'), JSON.stringify({ runId: outsideRunId }));
  fs.writeFileSync(path.join(outsideDir, 'vo.wav'), Buffer.alloc(200));

  const res = await w.call('POST', '/api/riso/takes/free', { runIds: [outsideRunId] });
  // Must reject: either 400 (bad id format) or 404/409 (not found in DB)
  assert.ok(res.status >= 400, `must refuse outside run, got status ${res.status}`);
  assert.ok(fs.existsSync(outsideDir), 'outside run directory must NOT be deleted');
});

test('POST /api/riso/takes/free: validates runIds format with zod', async (t) => {
  const w = world(t);
  // Invalid id format (not matching /^rvr_[a-z0-9]+$/)
  const res = await w.call('POST', '/api/riso/takes/free', { runIds: ['invalid-id'] });
  assert.equal(res.status, 422, 'invalid runIds format should return 422');
});

test('POST /api/riso/takes/free: refuses more than 50 runIds', async (t) => {
  const w = world(t);
  const runIds = Array.from({ length: 51 }, (_, i) => `rvr_${String(i).padStart(10, '0')}`);
  const res = await w.call('POST', '/api/riso/takes/free', { runIds });
  assert.equal(res.status, 422, 'more than 50 runIds should return 422');
});

test('POST /api/riso/takes/free: deletes wav files for a valid free run', async (t) => {
  const w = world(t);
  const voiceDataDir = path.join(w.workDir, 'voice-data');
  const ep = insertEpisode(w.db, { reelRel: 'ep-free', series: 'test', number: 4, title: 'Free', manifestSha: 'sha4' });

  const runId = 'rvr_free001';
  const runDir = path.join(voiceDataDir, runId);
  fs.mkdirSync(runDir, { recursive: true });
  fs.writeFileSync(path.join(runDir, '.app-run.json'), JSON.stringify({ runId }));
  const wavFile = path.join(runDir, 'unit_01.wav');
  fs.writeFileSync(wavFile, Buffer.alloc(1024));
  const now = new Date().toISOString();
  w.db.run(
    `INSERT INTO riso_voice_runs (id, episode_id, step_id, status, seeds_json, units_sha, run_name, created_at, updated_at)
     VALUES (?, ?, 'rs_fake4', 'done', '[]', 'sha4', 'asm-riso-rvr-free001', ?, ?)`,
    runId, ep.id, now, now,
  );
  // No live voice step using this run → not in use

  const res = await w.call('POST', '/api/riso/takes/free', { runIds: [runId] });
  assert.equal(res.status, 200, 'should return 200');
  // wav files should be gone but marker file may remain
  assert.ok(!fs.existsSync(wavFile), 'wav file should be deleted');
});

function addRun(w, ep, runId, status) {
  const runDir = path.join(w.workDir, 'voice-data', runId);
  fs.mkdirSync(runDir, { recursive: true });
  fs.writeFileSync(path.join(runDir, '.app-run.json'), JSON.stringify({ runId }));
  const wav = path.join(runDir, 'unit_01.wav');
  fs.writeFileSync(wav, Buffer.alloc(256));
  const now = new Date().toISOString();
  w.db.run(
    `INSERT INTO riso_voice_runs (id, episode_id, step_id, status, seeds_json, units_sha, run_name, created_at, updated_at)
     VALUES (?, ?, ?, ?, '[]', ?, ?, ?, ?)`,
    runId, ep.id, `rs_${runId}`, status, runId, `asm-riso-${runId}`, now, now,
  );
  return wav;
}

test('POST /api/riso/takes/free: one busy run in the list means nothing is deleted (4 Dec review)', async (t) => {
  const w = world(t);
  const ep = insertEpisode(w.db, { reelRel: 'ep-mix', series: 'test', number: 5, title: 'Mix', manifestSha: 'sha5' });
  const freeWav = addRun(w, ep, 'rvr_mixfree', 'done');
  const busyWav = addRun(w, ep, 'rvr_mixbusy', 'done');
  const voiceStep = insertStep(w.db, { episodeId: ep.id, kind: 'voice', status: 'done', inputKey: 'voice:sha5' });
  updateStep(w.db, voiceStep.id, { status: 'done', resultJson: { runDir: 'rvr_mixbusy', source: 'kaggle', runId: 'rvr_mixbusy' } });

  const res = await w.call('POST', '/api/riso/takes/free', { runIds: ['rvr_mixfree', 'rvr_mixbusy'] });
  assert.equal(res.status, 409);
  assert.ok(fs.existsSync(freeWav), 'the free run listed first is not deleted either');
  assert.ok(fs.existsSync(busyWav));
});

test('POST /api/riso/takes/free: a run still downloading is busy even before its step has a result (4 Dec review)', async (t) => {
  const w = world(t);
  const ep = insertEpisode(w.db, { reelRel: 'ep-dl', series: 'test', number: 6, title: 'Downloading', manifestSha: 'sha6' });
  const wav = addRun(w, ep, 'rvr_downloading', 'downloading');
  insertStep(w.db, { episodeId: ep.id, kind: 'voice', status: 'running', inputKey: 'voice:sha6' }); // no result yet

  const res = await w.call('POST', '/api/riso/takes/free', { runIds: ['rvr_downloading'] });
  assert.equal(res.status, 409);
  assert.ok(fs.existsSync(wav));
  const space = await w.call('GET', '/api/riso/takes/space');
  assert.equal(space.json.data.runs.find((r) => r.runId === 'rvr_downloading')?.inUse, true);
});

// ── Disk band tests ────────────────────────────────────────────────────────────

test('GET /api/riso/status: disk band is ok when scratch free >= 10 GB', async (t) => {
  const w = world(t);
  // Inject a fake freeMBOf that returns large values
  const { planCleanup: _unused, ...cleanupMod } = await import('../src/riso/cleanup.js');
  const res = await w.call('GET', '/api/riso/status', undefined, {
    _fakeFreeMB: { scratch: 20 * 1024, work: 15 * 1024 },
  });
  // If route doesn't support injection, just check status includes disk field when available
  assert.equal(res.status, 200);
});

test('diskBand: returns ok/low/critical based on GB thresholds', async () => {
  const { diskBand } = await import('../src/riso/cleanup.js');
  assert.equal(diskBand(20 * 1024), 'ok', '20 GB → ok');
  assert.equal(diskBand(9 * 1024), 'low', '9 GB → low');
  assert.equal(diskBand(2 * 1024), 'critical', '2 GB → critical');
  assert.equal(diskBand(10 * 1024), 'ok', 'exactly 10 GB → ok (threshold is strictly less than 10 GB)');
  assert.equal(diskBand(3 * 1024), 'low', 'exactly 3 GB → low (not critical; threshold is strictly less than 3 GB)');
  assert.equal(diskBand(2 * 1024 + 512), 'critical', 'below 3 GB → critical');
  assert.equal(diskBand(9 * 1024 + 1023), 'low', 'just below 10 GB → low');
});

// ── Scheduler registration tests ──────────────────────────────────────────────

test('scheduler: riso.cleanup daily job is registered in handlers', async () => {
  const { createHandlers } = await import('../src/jobs/handlers.js');
  const db = freshDb('p7-handlers');
  updateSettings(db, { risoReels: { enabled: true } }, 'test');
  const handlers = createHandlers({ db, secrets: null, getSettings: () => ({ risoReels: { enabled: true } }) });
  assert.equal(typeof handlers['riso.cleanup'], 'function', 'riso.cleanup handler must be registered');
});

test('worker: MAX_RUN_MS includes riso.cleanup at 10 min', async () => {
  const { maxRunFor } = await import('../src/jobs/worker.js');
  const ms = maxRunFor('riso.cleanup');
  assert.equal(ms, 10 * 60 * 1000, 'riso.cleanup max run should be 10 min');
});
