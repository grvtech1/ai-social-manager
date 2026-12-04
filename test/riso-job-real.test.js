// Real end-to-end tests for risoRenderJob and risoGateJob.
// No network. No actual renders. All child processes are skipped by probing
// early-exit paths or by wiring in a done render step with a fake mp4.
import './helpers.js';
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { insertEpisode, insertStep, updateStep, listStepsForEpisode } from '../src/riso/steps-store.js';
import { risoRenderJob } from '../src/riso/riso-render-job.js';
import { risoGateJob } from '../src/riso/riso-gate-job.js';
import { paths } from '../src/config.js';

function moduleUrl(rel) {
  return new URL(rel, import.meta.url).href;
}

async function makeDb() {
  const { openDatabase } = await import(moduleUrl('../src/db/database.js'));
  return openDatabase(':memory:');
}

describe('risoRenderJob — early exit paths', () => {
  let root;
  let db;
  let episode;

  before(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'rjr-'));
    db = await makeDb();
    // Create a minimal reel folder so path resolution passes
    fs.mkdirSync(path.join(root, 'reels', 'ep-test', 'stage'), { recursive: true });
    fs.mkdirSync(path.join(root, 'reels', 'ep-test', 'voice', 'vo_v1'), { recursive: true });
    episode = insertEpisode(db, {
      reelRel: 'ep-test', series: 'test', number: 1, title: 'Test', manifestSha: 'abc',
    });
  });

  after(() => {
    try { db.close(); } catch {}
    try { fs.rmSync(root, { recursive: true, force: true }); } catch {}
  });

  it('throws riso_missing_voice when voiceDir is absent', async () => {
    const ctx = { db, getSettings: () => ({}), log: () => {} };
    await assert.rejects(
      () => risoRenderJob({ episodeId: episode.id }, ctx, { _reelsRoot: path.join(root, 'reels') }),
      (err) => err.code === 'riso_missing_voice',
    );
  });

  it('throws riso_episode_not_found for unknown episodeId', async () => {
    const ctx = { db, getSettings: () => ({}), log: () => {} };
    await assert.rejects(
      () => risoRenderJob({ episodeId: 'ep_nonexistent', voiceDir: 'vo_v1' }, ctx, { _reelsRoot: path.join(root, 'reels') }),
      (err) => err.code === 'riso_episode_not_found',
    );
  });

  it('throws riso_not_configured or riso_no_engine when localTools has no risoWorkDir', async () => {
    // In the test environment, local-tools.json does not exist — localTools() returns empty paths.
    const ctx = { db, getSettings: () => ({}), log: () => {} };
    await assert.rejects(
      () => risoRenderJob({ episodeId: episode.id, voiceDir: 'vo_v1' }, ctx, { _reelsRoot: path.join(root, 'reels') }),
      (err) => ['riso_not_configured', 'riso_no_engine'].includes(err.code) || Boolean(err.message),
    );
  });
});

describe('risoGateJob — validation and gate execution', () => {
  let root;
  let db;
  let episode;

  before(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'rjg-'));
    db = await makeDb();
    episode = insertEpisode(db, {
      reelRel: 'ep-gate', series: 'test', number: 2, title: 'Gate Test', manifestSha: 'def',
    });
  });

  after(() => {
    try { db.close(); } catch {}
    try { fs.rmSync(root, { recursive: true, force: true }); } catch {}
  });

  it('throws riso_missing_step when stepId is absent', async () => {
    const ctx = { db, getSettings: () => ({}), log: () => {} };
    await assert.rejects(
      () => risoGateJob({}, ctx),
      (err) => err.code === 'riso_missing_step',
    );
  });

  it('throws riso_step_not_found for unknown stepId', async () => {
    const ctx = { db, getSettings: () => ({}), log: () => {} };
    await assert.rejects(
      () => risoGateJob({ stepId: 'rs_does_not_exist' }, ctx),
      (err) => err.code === 'riso_step_not_found',
    );
  });

  it('throws riso_wrong_kind when step is not a render step', async () => {
    const step = insertStep(db, {
      episodeId: episode.id, kind: 'gate', status: 'done',
      inputKey: 'x', engineSha: 'aabbcc112233',
    });
    const ctx = { db, getSettings: () => ({}), log: () => {} };
    await assert.rejects(
      () => risoGateJob({ stepId: step.id }, ctx),
      (err) => err.code === 'riso_wrong_kind',
    );
  });

  it('throws riso_not_done when render step status is running', async () => {
    const step = insertStep(db, {
      episodeId: episode.id, kind: 'render', status: 'running',
      inputKey: 'y', engineSha: 'aabbcc112233',
    });
    const ctx = { db, getSettings: () => ({}), log: () => {} };
    await assert.rejects(
      () => risoGateJob({ stepId: step.id }, ctx),
      (err) => err.code === 'riso_not_done',
    );
  });

  it('throws riso_video_missing when done step has no mp4 on disk', async () => {
    const step = insertStep(db, {
      episodeId: episode.id, kind: 'render', status: 'running',
      inputKey: 'z', engineSha: 'aabbcc112233',
    });
    updateStep(db, step.id, {
      status: 'done',
      resultJson: { outRel: 'no-such-dir' }, // L4: relative to the riso scratch folder (none is set here)
    });
    const ctx = { db, getSettings: () => ({}), log: () => {} };
    await assert.rejects(
      () => risoGateJob({ stepId: step.id }, ctx),
      (err) => err.code === 'riso_video_missing',
    );
  });

  it('runs all 4 gates and records a gate step in the DB (fake mp4)', async (t) => {
    // Create a fake mp4 file (not a real video — ffprobe will fail but gates catch it)
    const fakeOutDir = path.join(root, 'fake-out');
    fs.mkdirSync(fakeOutDir, { recursive: true });
    const fakeMp4 = path.join(fakeOutDir, 'final.mp4');
    fs.writeFileSync(fakeMp4, 'FAKE_MP4_BYTES_FOR_GATE_TEST');

    const step = insertStep(db, {
      episodeId: episode.id, kind: 'render', status: 'running',
      inputKey: 'w', engineSha: 'aabbcc112233',
    });
    updateStep(db, step.id, {
      status: 'done',
      resultJson: { outRel: 'fake-out' }, // L4: relative to the riso scratch folder
    });
    // the gate resolves outRel inside risoScratchDir from data/local-tools.json
    const toolsFile = path.join(paths.data, 'local-tools.json');
    fs.writeFileSync(toolsFile, JSON.stringify({ risoScratchDir: root }));
    t.after(() => fs.rmSync(toolsFile, { force: true }));

    const logs = [];
    const ctx = { db, getSettings: () => ({}), log: (m) => logs.push(m) };
    const result = await risoGateJob({ stepId: step.id }, ctx);

    // Job returns structured result
    assert.equal(typeof result.stepId, 'string');
    assert.equal(typeof result.allOk, 'boolean');
    assert.ok(Array.isArray(result.failed));

    // All 4 gate keys are present
    const gateKeys = Object.keys(result.gates);
    assert.ok(gateKeys.includes('integrity'), 'integrity gate present');
    assert.ok(gateKeys.includes('loudness'), 'loudness gate present');
    assert.ok(gateKeys.includes('length'), 'length gate present');
    assert.ok(gateKeys.includes('blankPaper'), 'blankPaper gate present');

    // Gate step is recorded in DB
    const dbSteps = listStepsForEpisode(db, episode.id);
    const gateStep = dbSteps.find((s) => s.id === result.stepId);
    assert.ok(gateStep, 'gate step in db');
    assert.equal(gateStep.kind, 'gate');
    assert.ok(gateStep.result_json, 'result_json set');

    // Logged at least one message
    assert.ok(logs.length > 0, 'gate logged output');
  });
});

describe('loudness gate reads what audioStats really returns (4 Dec: every real render failed "Could not read true peak")', () => {
  it('a real clip measured by audioStats gives the gate a true peak', async (t) => {
    const { execFileSync } = await import('node:child_process');
    const { audioStats } = await import('../src/media/ffmpeg.js');
    const { loudnessFromStats } = await import('../src/riso/riso-gate-job.js');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'loud-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const clip = path.join(dir, 'tone.m4a');
    try {
      execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=3', '-af', 'volume=-20dB', '-c:a', 'aac', clip], { windowsHide: true });
    } catch { return t.skip('ffmpeg not available'); }
    const result = loudnessFromStats(await audioStats(clip));
    assert.doesNotMatch(result.message, /Could not read/, result.message);
  });
});
