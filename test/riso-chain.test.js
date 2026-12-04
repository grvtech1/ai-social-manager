// Phase 6 chain: voice/local route, pick N numbering, timeline→accepted-pick, stale flag.
//
// Run:
//   node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/riso-chain.test.js
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { Readable, Writable } from 'node:stream';
import { freshDb } from './helpers.js';
import { updateSettings, getSettings } from '../src/core/settings.js';
import { insertEpisode, insertStep, updateStep, getLiveStep, listStepsForEpisode } from '../src/riso/steps-store.js';
import { createRouter, fail } from '../src/web/http.js';
import { enqueue, retryJob } from '../src/jobs/queue.js';
import { LAPTOP_ONLY_JOBS } from '../src/web/phone.js';
import { registerRiso } from '../src/web/api-riso.js';
import { risoPickJob } from '../src/jobs/riso-pick.js';
import { risoTimelineJob } from '../src/jobs/riso-timeline.js';

function tmpDir(t) {
  const dir = fs.mkdtempSync(path.join(process.env.ASM_TEST_RUN_DIR || os.tmpdir(), 'riso-chain-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }));
  return dir;
}

// ── mock HTTP helpers (copied from riso-api.test.js) ─────────────────────────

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

function world(t, { enabled = true, worker = null } = {}) {
  const db = freshDb('riso-chain');
  updateSettings(db, { risoReels: { enabled } }, 'test');
  const base = tmpDir(t);
  const reelsRoot = path.join(base, 'reels');
  const voiceData = path.join(base, 'voice-data');
  fs.mkdirSync(reelsRoot, { recursive: true });
  fs.mkdirSync(voiceData, { recursive: true });
  const router = createRouter();
  registerRiso(router, { db, getSettings: () => getSettings(db), worker }, {
    _reelsRoot: reelsRoot,
    _risoWorkDir: base,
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
  return { db, router, reelsRoot, voiceData, base, call };
}

// ── Rule 2: insertVoiceStep helper ────────────────────────────────────────────

test('insertVoiceStep: exported from steps-store', async () => {
  const { insertVoiceStep } = await import('../src/riso/steps-store.js');
  assert.equal(typeof insertVoiceStep, 'function', 'insertVoiceStep must be exported');
});

test('insertVoiceStep: inserts a done voice step with result', async (t) => {
  const { insertVoiceStep } = await import('../src/riso/steps-store.js');
  const db = freshDb('ivs-ok');
  updateSettings(db, { risoReels: { enabled: true } }, 'test');
  const ep = insertEpisode(db, { reelRel: 'ep-ivs', series: 'test', number: 1, title: 'IVS', manifestSha: 'abc' });
  const step = insertVoiceStep(db, { episodeId: ep.id, inputKey: 'voice:sha1', status: 'done', result: { runDir: 'ep4-v1', source: 'local' } });
  assert.ok(step, 'should return a step');
  assert.equal(step.kind, 'voice');
  assert.equal(step.status, 'done');
  const r = JSON.parse(step.result_json);
  assert.equal(r.runDir, 'ep4-v1');
  assert.equal(r.source, 'local');
});

test('insertVoiceStep: supersedes an older live voice step', async (t) => {
  const { insertVoiceStep } = await import('../src/riso/steps-store.js');
  const db = freshDb('ivs-supersede');
  updateSettings(db, { risoReels: { enabled: true } }, 'test');
  const ep = insertEpisode(db, { reelRel: 'ep-ivs2', series: 'test', number: 2, title: 'IVS2', manifestSha: 'abc2' });
  const old = insertStep(db, { episodeId: ep.id, kind: 'voice', status: 'done', inputKey: 'voice:old', engineSha: null });
  updateStep(db, old.id, { status: 'done', resultJson: { runDir: 'old-run', source: 'kaggle' } });
  insertVoiceStep(db, { episodeId: ep.id, inputKey: 'voice:new', status: 'done', result: { runDir: 'new-run', source: 'local' } });
  const oldRow = db.get('SELECT * FROM riso_steps WHERE id = ?', old.id);
  assert.equal(oldRow.status, 'superseded', 'older voice step must be superseded');
  const live = getLiveStep(db, ep.id, 'voice');
  assert.ok(live);
  const r = JSON.parse(live.result_json);
  assert.equal(r.runDir, 'new-run');
});

// ── Rule 2: POST /api/riso/episodes/:id/voice/local ───────────────────────────

test('voice/local: flag off → 409', async (t) => {
  const w = world(t, { enabled: false });
  // Need an episode id; use a fake
  const res = await w.call('POST', '/api/riso/episodes/ep_fake/voice/local', { runDir: 'ep4-v1' });
  assert.equal(res.status, 409);
});

test('voice/local: phone session → 403', async (t) => {
  const w = world(t);
  const ep = insertEpisode(w.db, { reelRel: 'ep-phone', series: 't', number: 1, title: 'P', manifestSha: 'x' });
  const res = await w.call('POST', `/api/riso/episodes/${ep.id}/voice/local`, { runDir: 'ep4-v1' }, { viaPhone: true });
  assert.equal(res.status, 403);
});

test('voice/local: bad runDir name (contains slash) → 422', async (t) => {
  const w = world(t);
  const ep = insertEpisode(w.db, { reelRel: 'ep-badname', series: 't', number: 1, title: 'B', manifestSha: 'x' });
  const res = await w.call('POST', `/api/riso/episodes/${ep.id}/voice/local`, { runDir: '../evil' });
  assert.equal(res.status, 422, `expected 422 got ${res.status}: ${res.buffer.toString()}`);
});

test('voice/local: bad runDir name (too long) → 422', async (t) => {
  const w = world(t);
  const ep = insertEpisode(w.db, { reelRel: 'ep-long', series: 't', number: 1, title: 'L', manifestSha: 'x' });
  const res = await w.call('POST', `/api/riso/episodes/${ep.id}/voice/local`, { runDir: 'a'.repeat(65) });
  assert.equal(res.status, 422);
});

test('voice/local: runDir folder missing → 422', async (t) => {
  const w = world(t);
  const ep = insertEpisode(w.db, { reelRel: 'ep-missing', series: 't', number: 1, title: 'M', manifestSha: 'x' });
  const res = await w.call('POST', `/api/riso/episodes/${ep.id}/voice/local`, { runDir: 'no-such-run' });
  assert.equal(res.status, 422, `expected 422 got ${res.status}: ${res.buffer.toString()}`);
});

test('voice/local: symlink run dir → 422', async (t) => {
  const w = world(t);
  const ep = insertEpisode(w.db, { reelRel: 'ep-sym', series: 't', number: 1, title: 'S', manifestSha: 'x' });
  // Create a real dir elsewhere, symlink it into voice-data
  const realTarget = path.join(w.base, 'real-run-target');
  fs.mkdirSync(realTarget, { recursive: true });
  fs.writeFileSync(path.join(realTarget, 'asr.json'), '{}');
  const linkPath = path.join(w.voiceData, 'ep4-sym');
  try {
    fs.symlinkSync(realTarget, linkPath, 'junction');
  } catch {
    // On some systems, junction creation may fail — skip test
    t.skip('Cannot create symlink/junction in this environment');
    return;
  }
  const res = await w.call('POST', `/api/riso/episodes/${ep.id}/voice/local`, { runDir: 'ep4-sym' });
  assert.equal(res.status, 422, `symlink/junction must be refused: ${res.buffer.toString()}`);
});

test('voice/local: missing asr.json → 422', async (t) => {
  const w = world(t);
  const ep = insertEpisode(w.db, { reelRel: 'ep-noasr', series: 't', number: 1, title: 'NA', manifestSha: 'x' });
  fs.mkdirSync(path.join(w.voiceData, 'ep4-noasr'), { recursive: true });
  // No asr.json written
  const res = await w.call('POST', `/api/riso/episodes/${ep.id}/voice/local`, { runDir: 'ep4-noasr' });
  assert.equal(res.status, 422, `missing asr.json must be refused: ${res.buffer.toString()}`);
});

test('voice/local: success → 200, voice step done with result', async (t) => {
  const w = world(t);
  const ep = insertEpisode(w.db, { reelRel: 'ep-ok', series: 't', number: 1, title: 'OK', manifestSha: 'x' });
  const runDir = path.join(w.voiceData, 'ep4-ok');
  fs.mkdirSync(runDir, { recursive: true });
  fs.writeFileSync(path.join(runDir, 'asr.json'), JSON.stringify({ u1: { text: 'hi', best_seed: 1, takes: [] } }));
  const res = await w.call('POST', `/api/riso/episodes/${ep.id}/voice/local`, { runDir: 'ep4-ok' });
  assert.equal(res.status, 200, `expected 200 got ${res.status}: ${res.buffer.toString()}`);
  const body = res.json;
  assert.ok(body.ok);
  const step = getLiveStep(w.db, ep.id, 'voice');
  assert.ok(step, 'voice step must exist');
  assert.equal(step.status, 'done');
  const r = JSON.parse(step.result_json);
  assert.equal(r.runDir, 'ep4-ok');
  assert.equal(r.source, 'local');
});

test('voice/local: second call supersedes first voice step', async (t) => {
  const w = world(t);
  const ep = insertEpisode(w.db, { reelRel: 'ep-sup', series: 't', number: 1, title: 'Sup', manifestSha: 'x' });
  for (const name of ['ep4-sup1', 'ep4-sup2']) {
    const d = path.join(w.voiceData, name);
    fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(d, 'asr.json'), JSON.stringify({ u1: { text: 'hi', best_seed: 1, takes: [] } }));
  }
  await w.call('POST', `/api/riso/episodes/${ep.id}/voice/local`, { runDir: 'ep4-sup1' });
  const first = getLiveStep(w.db, ep.id, 'voice');
  await w.call('POST', `/api/riso/episodes/${ep.id}/voice/local`, { runDir: 'ep4-sup2' });
  const firstRow = w.db.get('SELECT * FROM riso_steps WHERE id = ?', first.id);
  assert.equal(firstRow.status, 'superseded');
  const live = getLiveStep(w.db, ep.id, 'voice');
  assert.ok(live);
  assert.equal(JSON.parse(live.result_json).runDir, 'ep4-sup2');
});

// ── Rule 3: pick N numbering ──────────────────────────────────────────────────

function makePickWorld(t, { voiceDirs = [] } = {}) {
  const db = freshDb('pick-n');
  updateSettings(db, { risoReels: { enabled: true } }, 'test');
  const dir = tmpDir(t);
  const reelRel = 'ep-pickN';
  const reelDir = path.join(dir, 'reels', reelRel);
  fs.mkdirSync(path.join(reelDir, 'voice', 'job-inputs'), { recursive: true });

  // Create existing vo_v* dirs
  for (const vd of voiceDirs) {
    fs.mkdirSync(path.join(reelDir, 'voice', vd), { recursive: true });
    fs.writeFileSync(path.join(reelDir, 'voice', vd, 'marker.txt'), vd);
  }

  // Minimal pick.json
  const pickCfg = {
    reel: reelRel, run: 'ep4-v1', review: '', chapters: [], hook: [], punch: [],
    beat_before: [], list: [], rise: [], numbers: [], must: {},
  };
  fs.writeFileSync(path.join(reelDir, 'voice', 'pick.json'), JSON.stringify(pickCfg), 'utf8');

  const ep = insertEpisode(db, { reelRel, series: 'test', number: 4, title: 'PickN', manifestSha: 'pn-sha' });
  const vs = insertStep(db, { episodeId: ep.id, kind: 'voice', status: 'done', inputKey: 'kv', engineSha: null });
  updateStep(db, vs.id, { status: 'done', resultJson: { runDir: 'ep4-v1', source: 'local' } });
  const ps = insertStep(db, { episodeId: ep.id, kind: 'pick', status: 'queued', parentId: vs.id, inputKey: 'kp', engineSha: 'e1' });

  return { db, dir, reelDir, ep, vs, ps };
}

test('pick N: no vo_v* exists → writes to voice/vo_v1/', async (t) => {
  const { db, dir, reelDir, ps } = makePickWorld(t, { voiceDirs: [] });
  await risoPickJob(
    { stepId: ps.id },
    { db, getSettings: () => getSettings(db), log: () => {} },
    {
      _fakePicker: async ({ outDir, tag }) => {
        fs.mkdirSync(outDir, { recursive: true });
        const picksFile = path.join(outDir, `picks_${tag}.json`);
        fs.writeFileSync(picksFile, JSON.stringify({ picks: [] }));
        fs.writeFileSync(path.join(outDir, 'vo.wav'), 'RIFF');
        return { picksFile, voDir: outDir, missing: [], totalLines: 0 };
      },
      _reelsRoot: path.join(dir, 'reels'),
    },
  );
  const step = db.get('SELECT * FROM riso_steps WHERE id = ?', ps.id);
  assert.equal(step.status, 'done');
  const r = JSON.parse(step.result_json);
  assert.equal(r.voiceDir, 'vo_v1');
  // Confirm the final dir was created (temp was renamed to vo_v1)
  assert.ok(fs.existsSync(path.join(reelDir, 'voice', 'vo_v1')), 'voice/vo_v1 must exist after rename');
});

test('pick N: vo_v1 and vo_v3 exist → writes to voice/vo_v4/', async (t) => {
  const { db, dir, reelDir, ps } = makePickWorld(t, { voiceDirs: ['vo_v1', 'vo_v3'] });
  await risoPickJob(
    { stepId: ps.id },
    { db, getSettings: () => getSettings(db), log: () => {} },
    {
      _fakePicker: async ({ outDir, tag }) => {
        fs.mkdirSync(outDir, { recursive: true });
        const picksFile = path.join(outDir, `picks_${tag}.json`);
        fs.writeFileSync(picksFile, JSON.stringify({ picks: [] }));
        fs.writeFileSync(path.join(outDir, 'vo.wav'), 'RIFF');
        return { picksFile, voDir: outDir, missing: [], totalLines: 0 };
      },
      _reelsRoot: path.join(dir, 'reels'),
    },
  );
  const r = JSON.parse(db.get('SELECT * FROM riso_steps WHERE id = ?', ps.id).result_json);
  assert.equal(r.voiceDir, 'vo_v4', `expected vo_v4, got ${r.voiceDir}`);
  assert.ok(fs.existsSync(path.join(reelDir, 'voice', 'vo_v4')), 'voice/vo_v4 must exist');
});

test('pick N: existing vo_v1 folder is untouched', async (t) => {
  const { db, dir, reelDir, ps } = makePickWorld(t, { voiceDirs: ['vo_v1'] });
  const markerBefore = fs.readFileSync(path.join(reelDir, 'voice', 'vo_v1', 'marker.txt'), 'utf8');
  await risoPickJob(
    { stepId: ps.id },
    { db, getSettings: () => getSettings(db), log: () => {} },
    {
      _fakePicker: async ({ outDir, tag }) => {
        fs.mkdirSync(outDir, { recursive: true });
        const picksFile = path.join(outDir, `picks_${tag}.json`);
        fs.writeFileSync(picksFile, JSON.stringify({ picks: [] }));
        fs.writeFileSync(path.join(outDir, 'vo.wav'), 'RIFF');
        return { picksFile, voDir: outDir, missing: [], totalLines: 0 };
      },
      _reelsRoot: path.join(dir, 'reels'),
    },
  );
  const markerAfter = fs.readFileSync(path.join(reelDir, 'voice', 'vo_v1', 'marker.txt'), 'utf8');
  assert.equal(markerAfter, markerBefore, 'vo_v1/marker.txt must be unchanged');
});

test('pick N: failed pick leaves no vo_vN folder', async (t) => {
  const { db, dir, reelDir, ps } = makePickWorld(t, { voiceDirs: [] });
  await assert.rejects(
    () => risoPickJob(
      { stepId: ps.id },
      { db, getSettings: () => getSettings(db), log: () => {} },
      {
        _fakePicker: async ({ outDir }) => {
          // Create the temp dir but throw before rename
          fs.mkdirSync(outDir, { recursive: true });
          throw new Error('picker crashed mid-way');
        },
        _reelsRoot: path.join(dir, 'reels'),
      },
    ),
  );
  // vo_v1 must NOT exist (temp was cleaned up or never renamed)
  assert.equal(fs.existsSync(path.join(reelDir, 'voice', 'vo_v1')), false, 'vo_v1 must not exist after failed pick');
});

// ── Rule 3: override patch file goes to scratch, not beside pick.json ─────────

test('pick N: override-patched pick.json is not written next to pick.json', async (t) => {
  const { db, dir, reelDir, ps } = makePickWorld(t, { voiceDirs: [] });
  await risoPickJob(
    { stepId: ps.id, overrides: { u1: 7 } },
    { db, getSettings: () => getSettings(db), log: () => {} },
    {
      _fakePicker: async ({ outDir, tag }) => {
        fs.mkdirSync(outDir, { recursive: true });
        const picksFile = path.join(outDir, `picks_${tag}.json`);
        fs.writeFileSync(picksFile, JSON.stringify({ picks: [] }));
        fs.writeFileSync(path.join(outDir, 'vo.wav'), 'RIFF');
        return { picksFile, voDir: outDir, missing: [], totalLines: 0 };
      },
      _reelsRoot: path.join(dir, 'reels'),
    },
  ).catch(() => {}); // may throw if no scratchDir configured; that's ok, just check the file
  // The old location next to pick.json must NOT exist
  assert.equal(
    fs.existsSync(path.join(reelDir, 'voice', 'pick.json.overrides.json')),
    false,
    'override patch must not be written beside pick.json',
  );
});

// ── Rule 4: timeline parent = accepted pick ───────────────────────────────────

test('timeline route: no accepted pick → 409 with correct message', async (t) => {
  const w = world(t);
  const ep = insertEpisode(w.db, { reelRel: 'ep-notl', series: 't', number: 1, title: 'NoTL', manifestSha: 'x' });
  // Insert a voice step (done) but no pick step
  const vs = insertStep(w.db, { episodeId: ep.id, kind: 'voice', status: 'done', inputKey: 'kv', engineSha: null });
  updateStep(w.db, vs.id, { status: 'done', resultJson: { runDir: 'ep4-v1', source: 'local' } });
  const res = await w.call('POST', `/api/riso/episodes/${ep.id}/timeline`);
  assert.equal(res.status, 409, `expected 409 got ${res.status}: ${res.buffer.toString()}`);
  const body = res.json;
  const msg = body.error?.message ?? body.message ?? '';
  assert.ok(msg.toLowerCase().includes('pick'), `message must mention 'pick': got "${msg}"`);
});

test('timeline route: done (not accepted) pick → 409', async (t) => {
  const w = world(t);
  const ep = insertEpisode(w.db, { reelRel: 'ep-notacc', series: 't', number: 1, title: 'NotAcc', manifestSha: 'x' });
  const vs = insertStep(w.db, { episodeId: ep.id, kind: 'voice', status: 'done', inputKey: 'kv', engineSha: null });
  updateStep(w.db, vs.id, { status: 'done', resultJson: { runDir: 'ep4-v1', source: 'local' } });
  const ps = insertStep(w.db, { episodeId: ep.id, kind: 'pick', status: 'done', parentId: vs.id, inputKey: 'kp', engineSha: 'e1' });
  updateStep(w.db, ps.id, { status: 'done', resultJson: { voiceDir: 'vo_v1' } });
  const res = await w.call('POST', `/api/riso/episodes/${ep.id}/timeline`);
  assert.equal(res.status, 409, `done-not-accepted pick must block timeline: ${res.buffer.toString()}`);
});

test('timeline job: uses voiceDir from accepted pick result', async (t) => {
  const db = freshDb('tl-pickvdir');
  updateSettings(db, { risoReels: { enabled: true } }, 'test');
  const dir = tmpDir(t);

  const reelDir = path.join(dir, 'reels', 'ep-tl-pick');
  fs.mkdirSync(path.join(reelDir, 'stage'), { recursive: true });
  fs.mkdirSync(path.join(reelDir, 'voice', 'vo_v3'), { recursive: true });
  fs.writeFileSync(path.join(reelDir, 'stage', 'episode.js'), 'export default {};');
  fs.writeFileSync(path.join(reelDir, 'voice', 'vo_v3', 'vo.wav'), 'RIFF');

  const ep = insertEpisode(db, { reelRel: 'ep-tl-pick', series: 'test', number: 1, title: 'TL Pick', manifestSha: 'tp1' });

  // Build the chain: voice → pick (accepted)
  const vs = insertStep(db, { episodeId: ep.id, kind: 'voice', status: 'done', inputKey: 'kv', engineSha: null });
  updateStep(db, vs.id, { status: 'done', resultJson: { runDir: 'ep4-v1', source: 'local' } });
  const ps = insertStep(db, { episodeId: ep.id, kind: 'pick', status: 'done', parentId: vs.id, inputKey: 'kp', engineSha: 'e1' });
  updateStep(db, ps.id, { status: 'accepted', resultJson: { voiceDir: 'vo_v3', picksSha: 'ps1', voSha: 'vs1' } });

  // Insert timeline step with pick as parent
  const tlStep = insertStep(db, { episodeId: ep.id, kind: 'timeline', status: 'queued', parentId: ps.id, inputKey: 'ktl', engineSha: 'eng1' });

  let seenVoiceDir;
  await risoTimelineJob(
    { stepId: tlStep.id },
    { db, getSettings: () => getSettings(db), log: () => {} },
    {
      _fakeBuild: async ({ voiceDir }) => {
        seenVoiceDir = voiceDir;
        return {
          timelineJson: { dur: 1, lines: [] },
          readcheck: { ok: true, total: 0, lines: [] },
          engineSha: 'eng1',
          voiceDir,
        };
      },
      _reelsRoot: path.join(dir, 'reels'),
    },
  );
  assert.equal(seenVoiceDir, 'vo_v3', `timeline job must pass pick's voiceDir, got ${seenVoiceDir}`);
});

// ── Rule 5: stale flag ────────────────────────────────────────────────────────

function makeStaleWorld(t) {
  const db = freshDb('stale');
  updateSettings(db, { risoReels: { enabled: true } }, 'test');
  const dir = tmpDir(t);
  const reelsRoot = path.join(dir, 'reels');
  fs.mkdirSync(reelsRoot, { recursive: true });
  const ep = insertEpisode(db, { reelRel: 'ep-stale', series: 'test', number: 1, title: 'Stale', manifestSha: 's1' });
  const vs = insertStep(db, { episodeId: ep.id, kind: 'voice', status: 'done', inputKey: 'kv', engineSha: null });
  updateStep(db, vs.id, { status: 'done', resultJson: { runDir: 'ep4-v1', source: 'local' } });
  return { db, dir, reelsRoot, ep, vs };
}

test('stale: timeline with superseded pick parent → stale:true in steps list', async (t) => {
  const { db, ep, vs, dir, reelsRoot } = makeStaleWorld(t);
  // pick1 accepted, then pick2 accepted (pick1 becomes superseded)
  const ps1 = insertStep(db, { episodeId: ep.id, kind: 'pick', status: 'done', parentId: vs.id, inputKey: 'kp1', engineSha: 'e1' });
  updateStep(db, ps1.id, { status: 'accepted', resultJson: { voiceDir: 'vo_v1' } });
  // timeline was built from pick1
  const tl1 = insertStep(db, { episodeId: ep.id, kind: 'timeline', status: 'done', parentId: ps1.id, inputKey: 'ktl1', engineSha: 'e1' });
  updateStep(db, tl1.id, { status: 'done', resultJson: { readcheck: { ok: true, total: 0, lines: [] }, voiceDir: 'vo_v1' } });
  // now a new pick is accepted; pick1 superseded
  const ps2 = insertStep(db, { episodeId: ep.id, kind: 'pick', status: 'done', parentId: vs.id, inputKey: 'kp2', engineSha: 'e1' });
  updateStep(db, ps2.id, { status: 'accepted', resultJson: { voiceDir: 'vo_v2' } });
  // accept supersedes ps1
  updateStep(db, ps1.id, { status: 'superseded' });

  // Now get the episodes/:id from the route
  const router = createRouter();
  registerRiso(router, { db, getSettings: () => getSettings(db) }, { _reelsRoot: reelsRoot });
  const req = mockReq('GET', undefined);
  const res = new MockRes();
  const m = router.match('GET', `/api/riso/episodes/${ep.id}`);
  if (!m) { assert.fail('route not found'); }
  try { await m.handler(req, res, { id: ep.id }, new URL(`http://x/api/riso/episodes/${ep.id}`)); } catch (err) { fail(res, err); }
  await settle(res);
  assert.equal(res.status, 200);
  const body = res.json;
  const steps = body.data?.steps ?? [];
  const tlInApi = steps.find((s) => s.id === tl1.id);
  assert.ok(tlInApi, 'timeline step must appear in steps');
  assert.equal(tlInApi.stale, true, 'timeline built from superseded pick must have stale:true');
});

test('stale: timeline with live accepted pick parent → stale:false', async (t) => {
  const { db, ep, vs, dir, reelsRoot } = makeStaleWorld(t);
  const ps = insertStep(db, { episodeId: ep.id, kind: 'pick', status: 'done', parentId: vs.id, inputKey: 'kp', engineSha: 'e1' });
  updateStep(db, ps.id, { status: 'accepted', resultJson: { voiceDir: 'vo_v1' } });
  const tl = insertStep(db, { episodeId: ep.id, kind: 'timeline', status: 'done', parentId: ps.id, inputKey: 'ktl', engineSha: 'e1' });
  updateStep(db, tl.id, { status: 'done', resultJson: { readcheck: { ok: true, total: 0, lines: [] }, voiceDir: 'vo_v1' } });

  const router = createRouter();
  registerRiso(router, { db, getSettings: () => getSettings(db) }, { _reelsRoot: reelsRoot });
  const req = mockReq('GET', undefined);
  const res = new MockRes();
  const m = router.match('GET', `/api/riso/episodes/${ep.id}`);
  try { await m.handler(req, res, { id: ep.id }, new URL(`http://x/api/riso/episodes/${ep.id}`)); } catch (err) { fail(res, err); }
  await settle(res);
  const body = res.json;
  const steps = body.data?.steps ?? [];
  const tlInApi = steps.find((s) => s.id === tl.id);
  assert.ok(tlInApi);
  assert.equal(tlInApi.stale, false);
});

test('stale: stills step with superseded pick grandparent → stale:true', async (t) => {
  const { db, ep, vs, dir, reelsRoot } = makeStaleWorld(t);
  const ps1 = insertStep(db, { episodeId: ep.id, kind: 'pick', status: 'done', parentId: vs.id, inputKey: 'kp1', engineSha: 'e1' });
  updateStep(db, ps1.id, { status: 'accepted', resultJson: { voiceDir: 'vo_v1' } });
  const tl = insertStep(db, { episodeId: ep.id, kind: 'timeline', status: 'done', parentId: ps1.id, inputKey: 'ktl', engineSha: 'e1' });
  updateStep(db, tl.id, { status: 'accepted', resultJson: { readcheck: { ok: true, total: 0, lines: [] }, voiceDir: 'vo_v1' } });
  const st = insertStep(db, { episodeId: ep.id, kind: 'stills', status: 'done', parentId: tl.id, inputKey: 'kst', engineSha: 'e1' });
  updateStep(db, st.id, { status: 'done', resultJson: { count: 5 } });

  // Now accept a new pick → ps1 superseded
  const ps2 = insertStep(db, { episodeId: ep.id, kind: 'pick', status: 'done', parentId: vs.id, inputKey: 'kp2', engineSha: 'e1' });
  updateStep(db, ps2.id, { status: 'accepted', resultJson: { voiceDir: 'vo_v2' } });
  updateStep(db, ps1.id, { status: 'superseded' });

  const router = createRouter();
  registerRiso(router, { db, getSettings: () => getSettings(db) }, { _reelsRoot: reelsRoot });
  const req = mockReq('GET', undefined);
  const res = new MockRes();
  const m = router.match('GET', `/api/riso/episodes/${ep.id}`);
  try { await m.handler(req, res, { id: ep.id }, new URL(`http://x/api/riso/episodes/${ep.id}`)); } catch (err) { fail(res, err); }
  await settle(res);
  const body = res.json;
  const steps = body.data?.steps ?? [];
  const stInApi = steps.find((s) => s.id === st.id);
  assert.ok(stInApi, 'stills step must appear');
  assert.equal(stInApi.stale, true, 'stills built from superseded pick lineage must have stale:true');
});

// Accepting or superseding a step changes only its status: the result the next step reads must survive
// (the Accept route calls updateStep with { status: 'accepted' } only; found at real-path acceptance, 3 Dec).
import { updateStep as updateStepKeep, getStepById as getStepKeep } from '../src/riso/steps-store.js';

test('updateStep: a status-only update keeps result_json and error; an explicit null still clears', async () => {
  const db = freshDb('step-keep');
  const ep = insertEpisode(db, { reelRel: 'keep', series: 's', number: 1, title: 'K', manifestSha: 'k' });
  const s = insertStep(db, { episodeId: ep.id, kind: 'pick', status: 'queued', inputKey: 'k1', engineSha: null });
  updateStepKeep(db, s.id, { status: 'done', resultJson: { voiceDir: 'vo_v2' } });
  updateStepKeep(db, s.id, { status: 'accepted' });
  assert.deepEqual(JSON.parse(getStepKeep(db, s.id).result_json), { voiceDir: 'vo_v2' });
  assert.ok(getStepKeep(db, s.id).decided_at, 'the decided time stays');
  updateStepKeep(db, s.id, { status: 'superseded' });
  assert.deepEqual(JSON.parse(getStepKeep(db, s.id).result_json), { voiceDir: 'vo_v2' });
  updateStepKeep(db, s.id, { status: 'failed', resultJson: null, error: 'x' });
  assert.equal(getStepKeep(db, s.id).result_json, null);
  assert.equal(getStepKeep(db, s.id).error, 'x');
});

// ── integration: the download marker is required only for folders the app downloaded itself ─────────
// collect.js downloads into voice-data/<run id> (rvr_...), so the tests use that real layout.
function appRunWorld(t) {
  const w = world(t);
  const ep = insertEpisode(w.db, { reelRel: 'ep-app', series: 't', number: 1, title: 'App', manifestSha: 'x' });
  const step = insertStep(w.db, { episodeId: ep.id, kind: 'voice', status: 'failed', inputKey: 'voice:app1' });
  const now = new Date().toISOString();
  w.db.run(
    `INSERT INTO riso_voice_runs (id, episode_id, step_id, status, owner, seeds_json, units_sha, run_name, created_at, updated_at)
     VALUES (?, ?, ?, 'failed', NULL, '[1]', 'sha', ?, ?, ?)`,
    'rvr_test1', ep.id, step.id, 'asm-riso-rvr-test1', now, now,
  );
  const mk = (name) => {
    const dir = path.join(w.voiceData, name);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'asr.json'), JSON.stringify({ u1: { text: 'hi', best_seed: 1, takes: [] } }));
    return dir;
  };
  return { w, ep, mk };
}

test('voice/local: an app voice run folder (named by run id) without .app-run.json is refused; with it, accepted', async (t) => {
  const { w, ep, mk } = appRunWorld(t);
  const dir = mk('rvr_test1');
  const refused = await w.call('POST', `/api/riso/episodes/${ep.id}/voice/local`, { runDir: 'rvr_test1' });
  assert.equal(refused.status, 422, `a broken app download must be refused, got ${refused.status}`);
  assert.match(refused.buffer.toString(), /did not finish downloading/);
  fs.writeFileSync(path.join(dir, '.app-run.json'), '{}');
  const ok = await w.call('POST', `/api/riso/episodes/${ep.id}/voice/local`, { runDir: 'rvr_test1' });
  assert.equal(ok.status, 200, `a finished app download is accepted, got ${ok.status}: ${ok.buffer.toString()}`);
});

test('voice/local: the marker rule cannot be skipped by letter case or a missing run row', async (t) => {
  const { w, ep, mk } = appRunWorld(t);
  mk('rvr_test1');
  // Windows finds the folder in any case; the name must still match what is on disk.
  const upper = await w.call('POST', `/api/riso/episodes/${ep.id}/voice/local`, { runDir: 'RVR_TEST1' });
  assert.equal(upper.status, 422, `a case-changed name must be refused, got ${upper.status}`);
  // A folder named like an app run but with no row is still an app download: marker required.
  mk('rvr_orphan9');
  const orphan = await w.call('POST', `/api/riso/episodes/${ep.id}/voice/local`, { runDir: 'rvr_orphan9' });
  assert.equal(orphan.status, 422, `an app-named folder without a marker must be refused, got ${orphan.status}`);
  assert.match(orphan.buffer.toString(), /did not finish downloading/);
});

test("voice/local: another episode's app voice run is refused", async (t) => {
  const { w, mk } = appRunWorld(t);
  const other = insertEpisode(w.db, { reelRel: 'ep-other', series: 't', number: 2, title: 'Other', manifestSha: 'y' });
  const dir = mk('rvr_test1');
  fs.writeFileSync(path.join(dir, '.app-run.json'), '{}');
  const res = await w.call('POST', `/api/riso/episodes/${other.id}/voice/local`, { runDir: 'rvr_test1' });
  assert.equal(res.status, 422, `got ${res.status}`);
  assert.match(res.buffer.toString(), /another episode/);
});

// ── review fixes: render queue, cancel, job retry ───────────────────────────
test('render: a second click while the first render is still queued is refused', async (t) => {
  const w = world(t);
  const ep = insertEpisode(w.db, { reelRel: 'ep-r', series: 't', number: 1, title: 'R', manifestSha: 'x' });
  const first = await w.call('POST', `/api/riso/episodes/${ep.id}/render`, { voiceDir: 'vo_v1' });
  assert.equal(first.status, 200, first.buffer.toString());
  const second = await w.call('POST', `/api/riso/episodes/${ep.id}/render`, { voiceDir: 'vo_v1' });
  assert.equal(second.status, 409, `a queued render must block a second one, got ${second.status}`);
});

function runningRender(w) {
  const ep = insertEpisode(w.db, { reelRel: 'ep-c', series: 't', number: 1, title: 'C', manifestSha: 'x' });
  const job = enqueue(w.db, { type: 'riso.render', payload: { episodeId: ep.id, voiceDir: 'vo_v1' }, maxAttempts: 1 });
  w.db.run("UPDATE jobs SET status = 'running' WHERE id = ?", job.id);
  const step = insertStep(w.db, { episodeId: ep.id, kind: 'render', status: 'running', inputKey: 'render:c', jobId: job.id });
  return { ep, job, step };
}

test('cancel: a running render is stopped through the worker (not refused by cancelJob)', async (t) => {
  const asked = [];
  const w = world(t, { worker: { requestCancel: (id) => { asked.push(id); return true; } } });
  const { job, step } = runningRender(w);
  const res = await w.call('POST', `/api/riso/steps/${step.id}/cancel`);
  assert.equal(res.status, 200, res.buffer.toString());
  assert.deepEqual(asked, [job.id]);
});

test('cancel: a render step with no job is not reported as cancelled', async (t) => {
  const w = world(t, { worker: { requestCancel: () => false } });
  const ep = insertEpisode(w.db, { reelRel: 'ep-n', series: 't', number: 1, title: 'N', manifestSha: 'x' });
  const step = insertStep(w.db, { episodeId: ep.id, kind: 'render', status: 'running', inputKey: 'render:n' });
  const res = await w.call('POST', `/api/riso/steps/${step.id}/cancel`);
  assert.equal(res.status, 409, `got ${res.status}`);
});

test('job list Retry cannot re-run riso timeline/stills/pick, and every riso job is laptop-only', () => {
  const db = freshDb('riso-retry');
  for (const type of ['riso.timeline', 'riso.stills', 'riso.pick']) {
    const job = enqueue(db, { type, payload: { stepId: 'x' } });
    db.run("UPDATE jobs SET status = 'failed' WHERE id = ?", job.id);
    assert.throws(() => retryJob(db, job.id), /again from the episode page/, type);
  }
  for (const type of ['riso.timeline', 'riso.stills', 'riso.pick', 'riso.render', 'riso.gate', 'riso.voice.dispatch']) {
    assert.ok(LAPTOP_ONLY_JOBS.has(type), `${type} must be laptop-only`);
  }
});

test('the worker passes its stop signal and job to every riso job', () => {
  const src = fs.readFileSync(new URL('../src/jobs/handlers.js', import.meta.url), 'utf8');
  for (const type of ['riso.timeline', 'riso.stills', 'riso.pick', 'riso.render', 'riso.gate']) {
    const line = src.split('\n').find((l) => l.includes(`'${type}': (payload, ctx) =>`));
    assert.ok(line, `${type} handler line`);
    assert.match(line, /signal: ctx\.signal, job: ctx\.job/, type);
  }
});

// ── review fixes: audio route (Range, plain files) and the pick body ─────────
function audioWorld(t) {
  const w = world(t);
  const ep = insertEpisode(w.db, { reelRel: 'ep-a', series: 't', number: 1, title: 'A', manifestSha: 'x' });
  const voice = insertStep(w.db, { episodeId: ep.id, kind: 'voice', status: 'done', inputKey: 'voice:a' });
  updateStep(w.db, voice.id, { status: 'done', resultJson: { runDir: 'ep-a-v1' } });
  const pick = insertStep(w.db, { episodeId: ep.id, kind: 'pick', status: 'done', parentId: voice.id, inputKey: 'pick:a' });
  const runDir = path.join(w.voiceData, 'ep-a-v1');
  fs.mkdirSync(runDir, { recursive: true });
  fs.writeFileSync(path.join(runDir, 'vo.wav'), Buffer.alloc(100, 7));
  return { w, ep, pick, runDir };
}

test('audio: a Range past the end answers 416 (never a hanging 206)', async (t) => {
  const { w, pick } = audioWorld(t);
  const res = await w.call('GET', `/api/riso/steps/${pick.id}/audio/vo.wav`, undefined, { headers: { range: 'bytes=500-600' } });
  assert.equal(res.status, 416);
  const back = await w.call('GET', `/api/riso/steps/${pick.id}/audio/vo.wav`, undefined, { headers: { range: 'bytes=60-10' } });
  assert.equal(back.status, 416, 'start after end');
});

test('audio: plain and suffix ranges are served exactly', async (t) => {
  const { w, pick } = audioWorld(t);
  const mid = await w.call('GET', `/api/riso/steps/${pick.id}/audio/vo.wav`, undefined, { headers: { range: 'bytes=10-19' } });
  assert.equal(mid.status, 206);
  assert.equal(mid.buffer.length, 10);
  const tail = await w.call('GET', `/api/riso/steps/${pick.id}/audio/vo.wav`, undefined, { headers: { range: 'bytes=-30' } });
  assert.equal(tail.status, 206);
  assert.equal(tail.headers['Content-Range'], 'bytes 70-99/100');
  assert.equal(tail.buffer.length, 30);
  const whole = await w.call('GET', `/api/riso/steps/${pick.id}/audio/vo.wav`);
  assert.equal(whole.status, 200);
  assert.equal(whole.buffer.length, 100);
});

test('audio: a symlinked wav is refused', async (t) => {
  const { w, pick, runDir } = audioWorld(t);
  const outside = path.join(w.base, 'outside.wav');
  fs.writeFileSync(outside, 'secret');
  const link = path.join(runDir, 'v_u600_s1.wav');
  try { fs.symlinkSync(outside, link, 'file'); } catch (err) {
    if (err.code === 'EPERM') { t.skip('creating a symlink needs a Windows privilege'); return; }
    throw err;
  }
  const res = await w.call('GET', `/api/riso/steps/${pick.id}/audio/v_u600_s1.wav`);
  assert.equal(res.status, 422, `got ${res.status}`);
});

test('pick: the body is checked (unit ids, whole-number seeds, no unknown keys)', async (t) => {
  const w = world(t);
  const ep = insertEpisode(w.db, { reelRel: 'ep-p', series: 't', number: 1, title: 'P', manifestSha: 'x' });
  for (const body of [
    { overrides: { '../x': 1 } },
    { overrides: { u600: 'seed' } },
    { overrides: { u600: 1.5 } },
    { overrides: { u600: -1 } },
    { overrides: Object.fromEntries(Array.from({ length: 65 }, (_, i) => [`u${i}`, 1])) },
    { style: 'Lively; rm', overrides: {} },
    { overrides: {}, extra: true },
  ]) {
    const res = await w.call('POST', `/api/riso/episodes/${ep.id}/pick`, body);
    assert.equal(res.status, 422, `${JSON.stringify(body).slice(0, 60)} -> ${res.status}`);
  }
});

test('job list Retry tells each riso job where to start it again (not the publishing message)', () => {
  const db = freshDb('riso-retry-msg');
  const expect = {
    'riso.render': /render again from the episode page/i,
    'riso.gate': /render again from the episode page/i,
    'riso.file': /Series page/,
    'riso.voice.dispatch': /voice run again/,
    'publish.post': /Publishing jobs are retried from the post/,
  };
  for (const [type, re] of Object.entries(expect)) {
    const job = enqueue(db, { type, payload: {} });
    db.run("UPDATE jobs SET status = 'failed' WHERE id = ?", job.id);
    assert.throws(() => retryJob(db, job.id), re, type);
  }
});

test('cancel: a render still marked running after an app restart says why it cannot be stopped', async (t) => {
  const w = world(t, { worker: { requestCancel: () => false } });
  const { step } = runningRender(w);
  const res = await w.call('POST', `/api/riso/steps/${step.id}/cancel`);
  assert.equal(res.status, 409);
  assert.match(res.buffer.toString(), /app restarted/);
});

// ── Episode detail names the running voice run (4 Dec review: Cancel after a page reload) ──

test('episode detail: activeVoiceRunId is the unfinished run, null once it finishes', async (t) => {
  const w = world(t);
  const ep = insertEpisode(w.db, { reelRel: 'ep-run', series: 's', number: 9, title: 'Run', manifestSha: 'r' });
  const now = new Date().toISOString();
  w.db.run(
    `INSERT INTO riso_voice_runs (id, episode_id, step_id, status, seeds_json, units_sha, run_name, created_at, updated_at)
     VALUES ('rvr_live1', ?, 'rs_x', 'running', '[]', 'u', 'asm-riso-live1', ?, ?)`, ep.id, now, now);
  let res = await w.call('GET', `/api/riso/episodes/${ep.id}`);
  assert.equal(res.json.data.activeVoiceRunId, 'rvr_live1');
  w.db.run("UPDATE riso_voice_runs SET status = 'done' WHERE id = 'rvr_live1'");
  res = await w.call('GET', `/api/riso/episodes/${ep.id}`);
  assert.equal(res.json.data.activeVoiceRunId, null);
});
