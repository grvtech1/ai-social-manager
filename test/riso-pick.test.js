// Phase 5: Tests for pick/takes-read.js, pick/overrides.js, pick/run-picker.js,
// riso.pick job integration, audio route traversal, and flag-off guards.
//
// Run:
//   node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/riso-pick.test.js
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { freshDb } from './helpers.js';
import { updateSettings, getSettings } from '../src/core/settings.js';
import { insertEpisode, insertStep, updateStep, getLiveStep } from '../src/riso/steps-store.js';
import { readTakes } from '../src/riso/pick/takes-read.js';
import { applyOverrides } from '../src/riso/pick/overrides.js';
import { risoPickJob } from '../src/jobs/riso-pick.js';

function tmpDir(t) {
  const dir = fs.mkdtempSync(path.join(process.env.ASM_TEST_RUN_DIR || os.tmpdir(), 'riso-pick-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }));
  return dir;
}

// ── readTakes: Zod over asr.json / report.json ────────────────────────────────

test('readTakes: minimal valid asr.json with two units', (t) => {
  const dir = tmpDir(t);
  const asr = {
    u100: {
      text: 'hello world',
      best_seed: 7,
      takes: [
        { seed: 7, dur: 2.0, heard: 'hello world', score: 0.98, words: [{ text: 'hello', start: 0.0, end: 0.5 }, { text: 'world', start: 0.5, end: 1.1 }] },
        { seed: 21, dur: 2.1, heard: 'hello world', score: 0.95, words: [] },
      ],
    },
    u101: {
      text: 'goodbye',
      best_seed: 42,
      takes: [
        { seed: 42, dur: 1.5, heard: 'goodbye', score: 0.99, words: [] },
      ],
    },
  };
  fs.writeFileSync(path.join(dir, 'asr.json'), JSON.stringify(asr), 'utf8');
  const result = readTakes(dir);
  assert.ok(result.ok, 'should parse ok');
  assert.equal(Object.keys(result.units).length, 2);
  assert.equal(result.units.u100.takes.length, 2);
  assert.equal(result.units.u101.takes[0].seed, 42);
});

test('readTakes: missing takes field → validation error', (t) => {
  const dir = tmpDir(t);
  const badAsr = { u100: { text: 'x', best_seed: 7 } }; // no 'takes'
  fs.writeFileSync(path.join(dir, 'asr.json'), JSON.stringify(badAsr), 'utf8');
  const result = readTakes(dir);
  assert.equal(result.ok, false);
  assert.ok(result.error, 'should have error');
});

test('readTakes: missing asr.json → error result, no throw', (t) => {
  const dir = tmpDir(t);
  const result = readTakes(dir);
  assert.equal(result.ok, false);
  assert.ok(result.error, 'should have error');
});

test('readTakes: extra unknown field is tolerated (passthrough)', (t) => {
  const dir = tmpDir(t);
  const asr = {
    u200: {
      text: 'test',
      best_seed: 3,
      takes: [{ seed: 3, dur: 1.0, heard: 'test', score: 0.90, words: [] }],
      _extra_field: 'ignored',
    },
  };
  fs.writeFileSync(path.join(dir, 'asr.json'), JSON.stringify(asr), 'utf8');
  const result = readTakes(dir);
  assert.equal(result.ok, true);
});

// ── applyOverrides: immutability check ────────────────────────────────────────

test('applyOverrides: returns a new frozen config object, never mutates original', () => {
  const original = Object.freeze({
    reel: 'ep-test',
    run: 'ep4-v1',
    review: 'some/path',
    chapters: ['u100'],
    hook: ['u101'],
    punch: [],
    beat_before: [],
    list: [],
    rise: [],
    numbers: [],
    must: {},
    force: {},
  });
  const overrides = { u100: 7, u101: 42 };
  const result = applyOverrides(original, overrides);

  // Result should be a new object
  assert.notEqual(result, original);
  // force entries should be set
  assert.equal(result.force.u100, 7);
  assert.equal(result.force.u101, 42);
  // original must be unchanged
  assert.deepEqual(original.force, {});
  // Result should be frozen
  assert.ok(Object.isFrozen(result), 'result should be frozen');
});

test('applyOverrides: empty overrides → new config with same force (empty)', () => {
  const original = Object.freeze({
    reel: 'ep-test', run: 'ep4-v1', review: '', chapters: [], hook: [], punch: [],
    beat_before: [], list: [], rise: [], numbers: [], must: {}, force: {},
  });
  const result = applyOverrides(original, {});
  assert.notEqual(result, original);
  assert.deepEqual(result.force, {});
});

test('applyOverrides: existing force entries are preserved and overridden', () => {
  const original = Object.freeze({
    reel: 'ep-test', run: 'ep4-v1', review: '', chapters: [], hook: [], punch: [],
    beat_before: [], list: [], rise: [], numbers: [], must: {}, force: { u100: 21 },
  });
  const overrides = { u100: 7, u200: 42 };
  const result = applyOverrides(original, overrides);
  // u100 is overridden by user choice
  assert.equal(result.force.u100, 7);
  assert.equal(result.force.u200, 42);
  assert.deepEqual(original.force, { u100: 21 }); // original untouched
});

// ── risoPickJob: job integration ──────────────────────────────────────────────

test('risoPickJob: flag off → throws riso_disabled', async (t) => {
  const db = freshDb('pick-flagoff');
  updateSettings(db, { risoReels: { enabled: false } }, 'test');
  await assert.rejects(
    () => risoPickJob({ stepId: 'rs_fake' }, { db, getSettings: () => getSettings(db), log: () => {} }),
    (err) => { assert.ok(err.message, 'should throw'); return true; },
  );
});

test('risoPickJob: missing step → throws', async (t) => {
  const db = freshDb('pick-nostep');
  updateSettings(db, { risoReels: { enabled: true } }, 'test');
  await assert.rejects(
    () => risoPickJob({ stepId: 'rs_nonexistent' }, { db, getSettings: () => getSettings(db), log: () => {} }),
    (err) => { assert.ok(err.message); return true; },
  );
});

test('risoPickJob: fake picker success → step done', async (t) => {
  const db = freshDb('pick-ok');
  updateSettings(db, { risoReels: { enabled: true } }, 'test');
  const dir = tmpDir(t);

  const reelDir = path.join(dir, 'reels', 'ep-pick');
  fs.mkdirSync(path.join(reelDir, 'voice'), { recursive: true });

  // Write a minimal pick.json
  const pickCfg = {
    reel: 'ep-pick', run: 'ep4-v1', review: '', chapters: [], hook: [], punch: [],
    beat_before: [], list: [], rise: [], numbers: [], must: {},
  };
  fs.writeFileSync(path.join(reelDir, 'voice', 'pick.json'), JSON.stringify(pickCfg), 'utf8');

  const episode = insertEpisode(db, { reelRel: 'ep-pick', series: 'test', number: 4, title: 'Pick', manifestSha: 'pick-sha' });
  const voiceStep = insertStep(db, { episodeId: episode.id, kind: 'voice', status: 'accepted', inputKey: 'k-vp', engineSha: null });
  updateStep(db, voiceStep.id, { status: 'accepted', resultJson: { voiceDir: 'vo_v1', runDir: 'ep4-v1' } });
  const pickStep = insertStep(db, { episodeId: episode.id, kind: 'pick', status: 'queued', parentId: voiceStep.id, inputKey: 'k-pp', engineSha: 'e1' });

  await risoPickJob(
    { stepId: pickStep.id },
    { db, getSettings: () => getSettings(db), log: () => {} },
    {
      // Rule 3: fake picker now receives outDir (the temp dir) and tag, and writes files there
      _fakePicker: async ({ outDir, tag }) => {
        fs.mkdirSync(outDir, { recursive: true });
        const picksFile = path.join(outDir, `picks_${tag}.json`);
        const picks = [{ id: 'u1', seed: 7 }, { id: 'u2', seed: 3 }, { id: 'u3', seed: 1 }, { id: 'u4', seed: 5 }, { id: 'u5', seed: 2 }];
        fs.writeFileSync(picksFile, JSON.stringify({ picks }), 'utf8');
        fs.writeFileSync(path.join(outDir, 'vo.wav'), 'RIFF-FAKE');
        return { picksFile, voDir: outDir, missing: [], totalLines: 5 };
      },
      _reelsRoot: path.join(dir, 'reels'),
    },
  );

  const updated = getLiveStep(db, episode.id, 'pick');
  assert.ok(updated);
  assert.equal(updated.status, 'done');
  const r = JSON.parse(updated.result_json);
  assert.equal(r.totalLines, 5);
  assert.deepEqual(r.missing, []);
  assert.equal(r.voiceDir, 'vo_v1', 'first run → vo_v1');
  assert.ok(r.picksSha, 'picksSha must be computed');
  assert.ok(r.voSha, 'voSha must be computed');
});

test('risoPickJob: fake picker fails → step marked failed', async (t) => {
  const db = freshDb('pick-fail');
  updateSettings(db, { risoReels: { enabled: true } }, 'test');
  const dir = tmpDir(t);
  fs.mkdirSync(path.join(dir, 'reels', 'ep-pfail', 'voice', 'job-inputs'), { recursive: true });
  const pickCfg = { reel: 'ep-pfail', run: 'ep4-v1', review: '', chapters: [], hook: [], punch: [], beat_before: [], list: [], rise: [], numbers: [], must: {} };
  fs.writeFileSync(path.join(dir, 'reels', 'ep-pfail', 'voice', 'pick.json'), JSON.stringify(pickCfg));

  const ep = insertEpisode(db, { reelRel: 'ep-pfail', series: 't', number: 5, title: 'PFail', manifestSha: 'z' });
  const vs = insertStep(db, { episodeId: ep.id, kind: 'voice', status: 'accepted', inputKey: 'kv3', engineSha: null });
  updateStep(db, vs.id, { status: 'accepted', resultJson: { voiceDir: 'vo_v1', runDir: 'ep4-v1' } });
  const ps = insertStep(db, { episodeId: ep.id, kind: 'pick', status: 'queued', parentId: vs.id, inputKey: 'kp3', engineSha: 'e1' });

  await assert.rejects(
    () => risoPickJob(
      { stepId: ps.id },
      { db, getSettings: () => getSettings(db), log: () => {} },
      {
        _fakePicker: async () => { throw new Error('picker crashed'); },
        _reelsRoot: path.join(dir, 'reels'),
      },
    ),
  );

  const step = db.get('SELECT * FROM riso_steps WHERE id = ?', ps.id);
  assert.equal(step.status, 'failed');
});

// ── audio route: allow-list and traversal ─────────────────────────────────────

test('isAllowedAudioName: v_<unit>_s<seed>.wav is allowed', async () => {
  const { isAllowedAudioName } = await import('../src/riso/pick/run-picker.js');
  assert.equal(isAllowedAudioName('v_u600_s7.wav'), true);
  assert.equal(isAllowedAudioName('v_u600b_s42.wav'), true);
  assert.equal(isAllowedAudioName('vo.wav'), true);
});

test('isAllowedAudioName: other names are not allowed', async () => {
  const { isAllowedAudioName } = await import('../src/riso/pick/run-picker.js');
  assert.equal(isAllowedAudioName('../evil.wav'), false);
  assert.equal(isAllowedAudioName('script_v1.md'), false);
  assert.equal(isAllowedAudioName('../../etc/passwd'), false);
  assert.equal(isAllowedAudioName('v_u600_s7.mp3'), false);
  assert.equal(isAllowedAudioName('v_u600_s7'), false);
  assert.equal(isAllowedAudioName(''), false);
});

// pick.py has no --runs option: it picks from the run named in its config. The job's own config must name the voice
// step's run, or a new Kaggle run would be picked from the old takes (found at integration, 3 Dec).
import { withRun } from '../src/riso/pick/run-picker.js';

test('withRun: a one-part config picks from the voice step run (run and parts[0].run), original untouched', () => {
  const cfg = Object.freeze({ reel: 'r', run: 'ep4-v1', parts: Object.freeze([Object.freeze({ run: 'ep4-v1', units: 'units_v1.json', skip: ['u600b'] })]) });
  const out = withRun(cfg, 'rvr_0abc123');
  assert.equal(out.run, 'rvr_0abc123');
  assert.equal(out.parts[0].run, 'rvr_0abc123');
  assert.deepEqual(out.parts[0].skip, ['u600b']);
  assert.equal(cfg.run, 'ep4-v1');
  assert.equal(cfg.parts[0].run, 'ep4-v1');
});

test('withRun: a config with no parts sets run only', () => {
  const out = withRun({ reel: 'r', run: 'old' }, 'new-run');
  assert.equal(out.run, 'new-run');
  assert.equal(out.parts, undefined);
});

test('withRun: a several-run config is kept only when the run is one of its parts, else refused', () => {
  const cfg = { reel: 'r', run: 'a', parts: [{ run: 'a', units: 'u1.json' }, { run: 'b', units: 'u2.json' }] };
  assert.deepEqual(withRun(cfg, 'b'), cfg);
  assert.throws(() => withRun(cfg, 'c'), /several voice runs/);
});

test('withRun: a bad run name is refused', () => {
  for (const bad of ['', '../x', 'a/b', 'a\b', '.hidden', 'x'.repeat(65), null]) {
    assert.throws(() => withRun({ run: 'a' }, bad), /not valid/, String(bad));
  }
});
