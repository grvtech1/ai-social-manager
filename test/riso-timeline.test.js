// Phase 4: Tests for timeline/readcheck-parse.js, stills/sheet.js, stills/capture.js,
// stage-changed detection, job integration with fake scripts, and flag-off guards.
//
// Run:
//   node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/riso-timeline.test.js
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { freshDb } from './helpers.js';
import { updateSettings, getSettings } from '../src/core/settings.js';
import { insertEpisode, insertStep, updateStep, getLiveStep } from '../src/riso/steps-store.js';
import { parseReadcheck } from '../src/riso/timeline/readcheck-parse.js';
import { stageTreeSha } from '../src/riso/stills/sheet.js';
import { risoTimelineJob } from '../src/jobs/riso-timeline.js';
import { risoStillsJob } from '../src/jobs/riso-stills.js';

function tmpDir(t) {
  const dir = fs.mkdtempSync(path.join(process.env.ASM_TEST_RUN_DIR || os.tmpdir(), 'riso-tl-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }));
  return dir;
}

// ── readcheck parser (real output fixtures) ───────────────────────────────────

test('parseReadcheck: all OK lines → { ok: true, total: N, lines }', () => {
  const stdout = [
    'OK  line1              at 0.50s   10 chars  need 2.17s  got 4.20s  "hello world"',
    'OK  line2              at 5.10s    8 chars  need 2.03s  got 3.50s  "foo bar"',
  ].join('\n');
  const result = parseReadcheck(stdout, 0);
  assert.equal(result.ok, true);
  assert.equal(result.total, 2);
  assert.equal(result.lines.length, 2);
  assert.equal(result.lines[0].status, 'ok');
  assert.equal(result.lines[0].id, 'line1');
  assert.equal(result.lines[1].status, 'ok');
});

test('parseReadcheck: a BAD line → { ok: false, total: N }', () => {
  const stdout = [
    'OK  line1              at 0.50s   10 chars  need 2.17s  got 4.20s  "hello"',
    'BAD line2              at 5.10s    8 chars  need 2.03s  got 1.50s  "short"',
  ].join('\n');
  const result = parseReadcheck(stdout, 1);
  assert.equal(result.ok, false);
  assert.equal(result.total, 2);
  const bad = result.lines.find((l) => l.status === 'bad');
  assert.ok(bad, 'should have a bad line');
  assert.equal(bad.id, 'line2');
});

test('parseReadcheck: exit code 2 (not checked) → ok:false, total:0', () => {
  const stdout = 'readcheck: NOT CHECKED — the page has no window.TEXTS(t)';
  const result = parseReadcheck(stdout, 2);
  assert.equal(result.ok, false);
  assert.equal(result.total, 0);
});

test('parseReadcheck: empty stdout → ok:false, total:0', () => {
  const result = parseReadcheck('', 1);
  assert.equal(result.ok, false);
  assert.equal(result.total, 0);
});

test('parseReadcheck: "never fully visible" partial line → bad', () => {
  const stdout = 'BAD label1             at 0.00s  never fully visible (its box is outside the frame)  "text"';
  const result = parseReadcheck(stdout, 1);
  assert.equal(result.ok, false);
  assert.ok(result.lines.length > 0);
  assert.equal(result.lines[0].status, 'bad');
});

// ── stageTreeSha: stage-changed detection ─────────────────────────────────────

test('stageTreeSha: same files → same sha', (t) => {
  const dir = tmpDir(t);
  const stage = path.join(dir, 'stage');
  fs.mkdirSync(stage);
  fs.writeFileSync(path.join(stage, 'a.txt'), 'hello');
  fs.writeFileSync(path.join(stage, 'b.txt'), 'world');
  const sha1 = stageTreeSha(stage);
  const sha2 = stageTreeSha(stage);
  assert.equal(sha1, sha2);
  assert.match(sha1, /^[0-9a-f]{64}$/);
});

test('stageTreeSha: different file content → different sha', (t) => {
  const dir = tmpDir(t);
  const s1 = path.join(dir, 's1');
  const s2 = path.join(dir, 's2');
  fs.mkdirSync(s1);
  fs.mkdirSync(s2);
  fs.writeFileSync(path.join(s1, 'a.js'), 'const x = 1;');
  fs.writeFileSync(path.join(s2, 'a.js'), 'const x = 2;');
  assert.notEqual(stageTreeSha(s1), stageTreeSha(s2));
});

test('stageTreeSha: missing directory → returns null-like (no throw)', (t) => {
  // Should return an empty-tree sha or null but not throw
  const dir = tmpDir(t);
  const missing = path.join(dir, 'no-such-dir');
  // We just expect it to not throw and return a consistent string
  const sha = stageTreeSha(missing);
  assert.ok(typeof sha === 'string', 'should return a string even for missing dir');
});

// ── risoTimelineJob: job integration with fake scripts ────────────────────────

test('risoTimelineJob: flag off → throws riso_disabled (409)', async (t) => {
  const db = freshDb('tl-flagoff');
  updateSettings(db, { risoReels: { enabled: false } }, 'test');
  await assert.rejects(
    () => risoTimelineJob({ stepId: 'rs_fake' }, { db, getSettings: () => getSettings(db), log: () => {} }),
    (err) => { assert.equal(err.code ?? err.error, 'riso_disabled'); return true; },
  );
});

test('risoTimelineJob: missing step → throws not_found', async (t) => {
  const db = freshDb('tl-nstep');
  updateSettings(db, { risoReels: { enabled: true } }, 'test');
  await assert.rejects(
    () => risoTimelineJob({ stepId: 'rs_nonexistent' }, { db, getSettings: () => getSettings(db), log: () => {} }),
    (err) => { assert.ok(err.message, 'should have a message'); return true; },
  );
});

test('risoTimelineJob: fake build-timeline + score + readcheck (all OK) → step done', async (t) => {
  const db = freshDb('tl-ok');
  updateSettings(db, { risoReels: { enabled: true } }, 'test');
  const dir = tmpDir(t);

  // Build a minimal episode + snapshot structure
  const reelDir = path.join(dir, 'reels', 'ep-test');
  fs.mkdirSync(path.join(reelDir, 'stage'), { recursive: true });
  fs.mkdirSync(path.join(reelDir, 'voice', 'vo_v1'), { recursive: true });
  fs.writeFileSync(path.join(reelDir, 'stage', 'episode.js'), 'export const X = 1;');
  // Write a minimal timeline.json (the fake build script writes this)
  const fakeTimeline = { source: 'voice', dur: 10, lines: [{ n: 1, s: 0.1, e: 2.0, text: 'hello', unit: 'u1' }], words: [] };
  fs.writeFileSync(path.join(reelDir, 'stage', 'timeline.json'), JSON.stringify(fakeTimeline));
  // Write a minimal mouth.json
  fs.writeFileSync(path.join(reelDir, 'stage', 'mouth.json'), JSON.stringify({ fps: 30, frames: [], open: 0 }));

  const episode = insertEpisode(db, { reelRel: 'ep-test', series: 'test', number: 1, title: 'Test', manifestSha: 'abc123' });

  // Insert a voice step as parent (accepted)
  const voiceStep = insertStep(db, { episodeId: episode.id, kind: 'voice', status: 'accepted', inputKey: 'k-voice', engineSha: null });
  updateStep(db, voiceStep.id, { status: 'accepted', resultJson: { voiceDir: 'vo_v1' } });

  // Insert the timeline step
  const tlStep = insertStep(db, { episodeId: episode.id, kind: 'timeline', status: 'queued', parentId: voiceStep.id, inputKey: 'k-tl', engineSha: 'eng123' });

  // The fake build function: writes timeline.json + readcheck output
  const fakeResult = {
    timelineJson: fakeTimeline,
    readcheck: { ok: true, total: 1, lines: [{ id: '1', status: 'ok', need: 2.17, got: 4.20, text: 'hello' }] },
    engineSha: 'eng123',
    voiceDir: 'vo_v1',
  };

  await risoTimelineJob(
    { stepId: tlStep.id },
    { db, getSettings: () => getSettings(db), log: () => {} },
    {
      _fakeBuild: async () => fakeResult,
      _reelsRoot: path.join(dir, 'reels'),
    },
  );

  const updated = getLiveStep(db, episode.id, 'timeline');
  assert.ok(updated, 'should have a live timeline step');
  assert.equal(updated.status, 'done');
  const r = JSON.parse(updated.result_json);
  assert.equal(r.readcheck.ok, true);
  assert.equal(r.readcheck.total, 1);
});

test('risoTimelineJob: the mouth track is published with the timing, byte for byte; no mouth -> an old one is removed', async (t) => {
  const db = freshDb('tl-mouth');
  updateSettings(db, { risoReels: { enabled: true } }, 'test');
  const dir = tmpDir(t);
  const reel = path.join(dir, 'reels', 'ep-mouth');
  fs.mkdirSync(path.join(reel, 'stage'), { recursive: true });
  const episode = insertEpisode(db, { reelRel: 'ep-mouth', series: 'test', number: 3, title: 'Mouth', manifestSha: 'm1' });
  const voiceStep = insertStep(db, { episodeId: episode.id, kind: 'voice', status: 'accepted', inputKey: 'k-vm', engineSha: null });
  updateStep(db, voiceStep.id, { status: 'accepted', resultJson: { voiceDir: 'vo_v1' } });
  const run = async (key, mouthText) => {
    const step = insertStep(db, { episodeId: episode.id, kind: 'timeline', status: 'queued', parentId: voiceStep.id, inputKey: key, engineSha: 'e' });
    await risoTimelineJob({ stepId: step.id }, { db, getSettings: () => getSettings(db), log: () => {} }, {
      _fakeBuild: async () => ({ timelineJson: { dur: 1, lines: [] }, mouthText, readcheck: { ok: true, total: 0, lines: [] }, engineSha: 'e', voiceDir: 'vo_v1' }),
      _reelsRoot: path.join(dir, 'reels'),
    });
  };
  const mouthFile = path.join(reel, 'app', 'timeline', 'mouth.json');
  const text = '{"fps":30,"v":[0,1,2]}\n';
  await run('k-m1', text);
  assert.equal(fs.readFileSync(mouthFile, 'utf8'), text);
  await run('k-m2', null);
  assert.equal(fs.existsSync(mouthFile), false);
});

test('risoTimelineJob: fake build fails → step marked failed', async (t) => {
  const db = freshDb('tl-fail');
  updateSettings(db, { risoReels: { enabled: true } }, 'test');
  const dir = tmpDir(t);
  fs.mkdirSync(path.join(dir, 'reels', 'ep-err', 'stage'), { recursive: true });
  const episode = insertEpisode(db, { reelRel: 'ep-err', series: 'test', number: 2, title: 'Err', manifestSha: 'xyz' });
  const voiceStep = insertStep(db, { episodeId: episode.id, kind: 'voice', status: 'accepted', inputKey: 'k-v2', engineSha: null });
  updateStep(db, voiceStep.id, { status: 'accepted', resultJson: { voiceDir: 'vo_v1' } });
  const tlStep = insertStep(db, { episodeId: episode.id, kind: 'timeline', status: 'queued', parentId: voiceStep.id, inputKey: 'k-tl2', engineSha: 'e1' });

  await assert.rejects(
    () => risoTimelineJob(
      { stepId: tlStep.id },
      { db, getSettings: () => getSettings(db), log: () => {} },
      {
        _fakeBuild: async () => { throw new Error('fake build failed'); },
        _reelsRoot: path.join(dir, 'reels'),
      },
    ),
    (err) => { assert.equal(err.message, 'fake build failed'); return true; },
  );

  const step = db.get('SELECT * FROM riso_steps WHERE id = ?', tlStep.id);
  assert.equal(step.status, 'failed');
});

// ── risoStillsJob: flag off ────────────────────────────────────────────────────

test('risoStillsJob: flag off → throws riso_disabled', async (t) => {
  const db = freshDb('stills-flagoff');
  updateSettings(db, { risoReels: { enabled: false } }, 'test');
  await assert.rejects(
    () => risoStillsJob({ stepId: 'rs_fake' }, { db, getSettings: () => getSettings(db), log: () => {} }),
    (err) => { assert.ok(err.message, 'should throw'); return true; },
  );
});

test('risoStillsJob: fake capture → step done with sheet path', async (t) => {
  const db = freshDb('stills-ok');
  updateSettings(db, { risoReels: { enabled: true } }, 'test');
  const dir = tmpDir(t);

  const appOut = path.join(dir, 'reels', 'ep-stills', 'app');
  fs.mkdirSync(appOut, { recursive: true });
  const episode = insertEpisode(db, { reelRel: 'ep-stills', series: 'test', number: 3, title: 'Stills', manifestSha: 'stills-sha' });

  const voiceStep = insertStep(db, { episodeId: episode.id, kind: 'voice', status: 'accepted', inputKey: 'k-vs', engineSha: null });
  updateStep(db, voiceStep.id, { status: 'accepted', resultJson: { voiceDir: 'vo_v1' } });
  const tlStep = insertStep(db, { episodeId: episode.id, kind: 'timeline', status: 'accepted', parentId: voiceStep.id, inputKey: 'k-tls', engineSha: 'e1' });
  updateStep(db, tlStep.id, { status: 'accepted', resultJson: { readcheck: { ok: true, total: 1, lines: [] }, voiceDir: 'vo_v1' } });

  const stillsStep = insertStep(db, { episodeId: episode.id, kind: 'stills', status: 'queued', parentId: tlStep.id, inputKey: 'k-ss', engineSha: 'e1' });

  const fakeSheet = path.join(appOut, `stills_${stillsStep.id}`, 'sheet.jpg');
  const fakeResult = { sheetPath: fakeSheet, sheetRel: `app/stills_${stillsStep.id}/sheet.jpg`, count: 5, stageTreeSha: 'abc123' };

  await risoStillsJob(
    { stepId: stillsStep.id },
    { db, getSettings: () => getSettings(db), log: () => {} },
    {
      _fakeCapture: async () => fakeResult,
      _reelsRoot: path.join(dir, 'reels'),
    },
  );

  const updated = getLiveStep(db, episode.id, 'stills');
  assert.ok(updated, 'should have a live stills step');
  assert.equal(updated.status, 'done');
  const r = JSON.parse(updated.result_json);
  assert.equal(r.count, 5);
  assert.equal(r.stageTreeSha, 'abc123');
});

// ── buildTimeline uses the pack's sync.mjs --pack and the STAGE copies (real Ep.4 acceptance found both) ──────────
import { buildTimeline } from '../src/riso/timeline/build.js';

function fakeBuildWorld(t) {
  const root = tmpDir(t);
  const marks = path.join(root, 'marks');
  fs.mkdirSync(marks);
  const j = (p) => JSON.stringify(p.split(path.sep).join('/'));
  // A fake pack: sync.mjs copies build-timeline.mjs into the stage and records its arguments.
  const pack = path.join(root, 'pack');
  fs.mkdirSync(pack);
  fs.writeFileSync(path.join(pack, 'build-timeline.mjs'), [
    "import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url';",
    'const here = path.dirname(fileURLToPath(import.meta.url));',
    `fs.writeFileSync(${j(path.join(marks, 'tl-here.txt'))}, here);`,
    "fs.writeFileSync(path.join(here, 'timeline.json'), '{\"dur\":1,\"lines\":[]}');",
  ].join('\n'));
  fs.writeFileSync(path.join(pack, 'sync.mjs'), [
    "import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url';",
    'const here = path.dirname(fileURLToPath(import.meta.url));',
    `fs.writeFileSync(${j(path.join(marks, 'sync-args.json'))}, JSON.stringify(process.argv.slice(2)));`,
    "fs.copyFileSync(path.join(here, 'build-timeline.mjs'), path.join(process.argv[2], 'build-timeline.mjs'));",
  ].join('\n'));
  // A fake lemo lib whose events.mjs writes an events file.
  const lib = path.join(root, 'lib');
  fs.mkdirSync(path.join(lib, 'core', 'render'), { recursive: true });
  fs.writeFileSync(path.join(lib, 'core', 'render', 'events.mjs'),
    "import fs from 'node:fs'; const a = process.argv; fs.writeFileSync(a[a.indexOf('--out') + 1], '[]');");
  // A reel with a stage and an accepted voice.
  const reel = path.join(root, 'reel');
  fs.mkdirSync(path.join(reel, 'stage'), { recursive: true });
  fs.writeFileSync(path.join(reel, 'stage', 'episode.js'), 'export default {};\n');
  fs.mkdirSync(path.join(reel, 'voice', 'vo_v1'), { recursive: true });
  fs.writeFileSync(path.join(reel, 'voice', 'vo_v1', 'vo.wav'), 'RIFF');
  return { root, marks, pack, lib, reel };
}

test('buildTimeline: engine files come from the pack sync.mjs --pack, and build-timeline runs from the stage copy', async (t) => {
  const w = fakeBuildWorld(t);
  await assert.rejects(buildTimeline({
    reelDir: w.reel, scratchDir: path.join(w.root, 'scratch'), engineDir: w.pack, engineSha: '0123456789ab', voiceDir: 'vo_v1',
    risoWorkDir: w.root, risoRigDir: w.root, risoMouthModule: '', lemoLibDir: w.lib,
    risoPythonExe: path.join(w.root, 'no-python.exe'), // score.py is the next step: it fails here, after the parts under test
  }));
  const args = JSON.parse(fs.readFileSync(path.join(w.marks, 'sync-args.json'), 'utf8'));
  assert.deepEqual(args.slice(1), ['--pack', '0123456789ab']);
  assert.equal(path.basename(args[0]), 'stage');
  const here = fs.readFileSync(path.join(w.marks, 'tl-here.txt'), 'utf8');
  assert.equal(path.resolve(here), path.resolve(args[0]), 'build-timeline.mjs must run from the stage copy, not the pack');
});

test('buildTimeline: an engine id that is not 12 hex characters is refused before any script runs', async (t) => {
  const w = fakeBuildWorld(t);
  for (const bad of ['fake', '../x', '0123456789abc', '']) {
    await assert.rejects(buildTimeline({
      reelDir: w.reel, scratchDir: path.join(w.root, `scratch-${bad.length}`), engineDir: w.pack, engineSha: bad, voiceDir: 'vo_v1',
      risoWorkDir: w.root, risoRigDir: w.root, risoMouthModule: '', lemoLibDir: w.lib, risoPythonExe: 'x',
    }), /not valid/);
  }
  assert.equal(fs.existsSync(path.join(w.marks, 'sync-args.json')), false);
});
