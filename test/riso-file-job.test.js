// Tests for src/riso/file/riso-file-job.js (Phase 2B)
// TDD: written before the implementation; run with:
//   node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/riso-file-job.test.js
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { freshDb } from './helpers.js';
import { paths, ensureDataDirs } from '../src/config.js';
import { getSettings } from '../src/core/settings.js';
import { updateSettings } from '../src/core/settings.js';
import { createContentItem, addVersion } from '../src/content/store.js';
import { validatePackage } from '../src/content/package-schema.js';
import { withDelivery } from '../src/content/delivery.js';
import { transition } from '../src/content/states.js';
import { probe } from '../src/media/ffmpeg.js';
import { toSrt, toVtt } from '../src/media/captions.js';
import { canonicalJson, newId, nowIso, sha256, sha256File } from '../src/core/util.js';
import { createHash } from 'node:crypto';
import { insertEpisode, insertStep, updateStep, listStepsForEpisode } from '../src/riso/steps-store.js';
import { risoFileJob } from '../src/riso/file/riso-file-job.js';

// ---- Helpers ----

function tmpDir(t) {
  const dir = fs.mkdtempSync(path.join(process.env.ASM_TEST_RUN_DIR || os.tmpdir(), 'riso-job-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }));
  return dir;
}

/** Create a minimal valid test MP4 (1080x1920 H.264, AAC 48kHz, moov-first). */
function makeTestMp4(dir, name = 'final.mp4') {
  const mp4 = path.join(dir, name);
  const r = spawnSync('ffmpeg', [
    '-v', 'error', '-y',
    '-f', 'lavfi', '-i', 'color=black:s=1080x1920:r=30',
    '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo',
    '-t', '3',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-preset', 'ultrafast',
    '-c:a', 'aac',
    '-movflags', '+faststart',
    mp4,
  ], { encoding: 'utf8' });
  if (r.status !== 0 || !fs.existsSync(mp4)) {
    throw new Error(`ffmpeg failed: ${r.stderr?.slice(0, 300)}`);
  }
  return mp4;
}

/** Minimal valid import_def.json for 3 clips c1 (hook), c2 (explanation), c3 (cta). */
const MINIMAL_DEF = {
  NOTE: 'test episode for job tests',
  TOPIC: {
    title: 'Test Episode',
    pillar: 'tutorial',
    series: 'Test Series',
    audience: 'developers',
    problem: 'Understanding AI',
    question: 'How does AI work?',
    takeaway: 'AI uses patterns',
  },
  SOURCES: [{ id: 's1', url: 'https://example.com/source', publisher: 'Example', title: 'Source' }],
  CLAIMS: [{ id: 'c1', type: 'confirmed_fact', sourceIds: ['s1'], text: 'AI uses patterns.' }],
  SCENES: {
    c1: { id: 'sc1', role: 'hook', kicker: 'Hook', headline: 'Hook headline', claimIds: [] },
    c2: { id: 'sc2', role: 'explanation', kicker: 'Explain', headline: 'Explanation headline', claimIds: ['c1'] },
    c3: { id: 'sc3', role: 'cta', headline: 'Subscribe now', sub: 'Comment below', claimIds: [] },
  },
  HOOKS: [
    { text: 'Hook A for testing', angle: 'question', rationale: 'why A' },
    { text: 'Hook B for testing', angle: 'outcome', rationale: 'why B' },
    { text: 'Hook C for testing', angle: 'myth', rationale: 'why C' },
  ],
  HOOK_RATIONALE: 'brand-first hook for test',
  COVER: ['cover', 0.5],
  COVER_TEXT: 'Test cover text',
  IG_CAPTION: ['Test caption #AI'],
  IG_HASHTAGS: ['#AI'],
  YT_TITLE: 'Test Episode YouTube',
  YT_DESCRIPTION: ['Test description for YouTube.'],
  YT_TAGS: ['ai', 'test'],
  STOCK: 'None',
  HOW: 'Created by test code for unit testing',
  TTS_PROVIDER: 'indicf5-clone',
  VOICE_SOURCE: 'own_clone',
  VOICE_CONSENT: true,
  VOICE_ASSET_NAME: 'AI clone of the creator\'s voice',
  VOICE_LICENSE: 'IndicF5 MIT',
  VOICE_NOTE: 'The narration is an AI clone.',
  MUSIC: 'none',
  SFX: 'none',
};

/** Minimal stage/timeline.json for 3 clips with 1 word each. dur=3s. */
const MINIMAL_TIMELINE = {
  dur: 3.0,
  lines: [
    { n: 1, s: 0.0, e: 1.0 },
    { n: 2, s: 1.0, e: 2.0 },
    { n: 3, s: 2.0, e: 3.0 },
  ],
  words: [
    { w: 'hello', s: 0.1, line: 1 },
    { w: 'world', s: 1.1, line: 2 },
    { w: 'done', s: 2.1, line: 3 },
  ],
  source: 'test',
};

/** Minimal clips.json: 3 clips matching MINIMAL_TIMELINE lines. */
const MINIMAL_CLIPS = { clips: { c1: [1], c2: [2], c3: [3] }, cover: 1.0 };

/**
 * Set up a minimal reel folder with all required files.
 * Returns { reelsRoot, reelDir, reelRel }.
 */
function setupReelFolder(base) {
  const reelsRoot = path.join(base, 'reels');
  const reelRel = 'test-ep';
  const reelDir = path.join(reelsRoot, reelRel);
  fs.mkdirSync(path.join(reelDir, 'import'), { recursive: true });
  fs.mkdirSync(path.join(reelDir, 'stage'), { recursive: true });
  fs.mkdirSync(path.join(reelDir, 'app'), { recursive: true });
  fs.mkdirSync(path.join(reelDir, 'research'), { recursive: true });
  fs.mkdirSync(path.join(reelDir, 'voice'), { recursive: true });

  const manifest = {
    series: 'Test Series', number: 1, title: 'Test Episode', slug: 'test-ep',
    script: 'research/script.md', units: 'voice/units.json', stage: 'stage/episode.js',
    importDef: 'import/import_def.json', clips: 'import/clips.json',
  };
  fs.writeFileSync(path.join(reelDir, 'episode.json'), JSON.stringify(manifest));
  fs.writeFileSync(path.join(reelDir, 'import', 'import_def.json'), JSON.stringify(MINIMAL_DEF));
  fs.writeFileSync(path.join(reelDir, 'import', 'clips.json'), JSON.stringify(MINIMAL_CLIPS));
  fs.writeFileSync(path.join(reelDir, 'stage', 'timeline.json'), JSON.stringify(MINIMAL_TIMELINE));
  fs.writeFileSync(path.join(reelDir, 'research', 'script.md'), '1. Line one.\n2. Line two.\n');
  fs.writeFileSync(path.join(reelDir, 'voice', 'units.json'), JSON.stringify({ units: [{ id: 'u1', text: 'T' }] }));
  fs.writeFileSync(path.join(reelDir, 'stage', 'episode.js'), '// scene');
  return { reelsRoot, reelDir, reelRel };
}

function validateImportTimelineTest(timeline) {
  if (!timeline) return null;
  return {
    ...timeline,
    captions: (timeline.captions ?? []).map((cue) => ({
      start: cue.start, end: cue.end, words: cue.words,
    })),
  };
}

function makeAppMods() {
  return {
    getSettings,
    createContentItem,
    addVersion,
    getItem: (db, id) => db.get('SELECT * FROM content_items WHERE id = ?', id),
    validatePackage,
    withDelivery,
    transition,
    probe,
    toSrt,
    toVtt,
    canonicalJson,
    newId,
    nowIso,
    sha256,
    sha256File,
    runQc: async () => ({ result: 'pass', counts: {}, qcId: 'qc_test' }),
    afterRenderFiledSafe: null,
    createBackup: async () => {},
    validateImportTimeline: validateImportTimelineTest,
    ensureDataDirs,
    // evidence: pre-create rows so no HTTP calls needed
    addEvidenceFromUrl: async (db, input) => {
      const id = newId('ev');
      const now = nowIso();
      db.run(
        'INSERT OR IGNORE INTO evidence (id, url, publisher, status, trust_tier, is_vendor, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)',
        id, input.url, input.publisher ?? '', 'fetched', input.trust_tier ?? 'reputable', input.is_vendor ? 1 : 0, now, now,
      );
      return db.get('SELECT * FROM evidence WHERE url = ?', input.url);
    },
  };
}

// ---- Tests ----

test('risoFileJob: dry run returns guard results, writes no content rows', async (t) => {
  ensureDataDirs();
  const base = tmpDir(t);
  const { reelsRoot, reelDir, reelRel } = setupReelFolder(base);
  makeTestMp4(path.join(reelDir, 'app'));

  const db = freshDb('job-dry');
  updateSettings(db, { risoReels: { enabled: true } }, 'test');
  const episode = insertEpisode(db, { reelRel, series: 'Test Series', number: 1, title: 'Test Episode', manifestSha: 'sha_test' });

  const result = await risoFileJob(
    { episodeId: episode.id, mode: 'dry' },
    { db, paths, getSettings: () => getSettings(db), appMods: makeAppMods(), log: () => {} },
    { _reelsRoot: reelsRoot },
  );

  assert.ok(result, 'result must be returned');
  assert.equal(result.dryRun, true, 'dry run flag');
  assert.ok(Array.isArray(result.guards), 'guards array present');

  // No content items written
  assert.equal(db.all('SELECT id FROM content_items').length, 0, 'no content items in dry run');

  // A step row was written
  const steps = listStepsForEpisode(db, episode.id);
  assert.equal(steps.length, 1, 'one step recorded');
  assert.equal(steps[0].kind, 'file', 'step kind is file');
  assert.ok(steps[0].status === 'done', 'step status is done');
});

test('risoFileJob: save writes content item and updates episode content_id', async (t) => {
  ensureDataDirs();
  const base = tmpDir(t);
  const { reelsRoot, reelDir, reelRel } = setupReelFolder(base);
  makeTestMp4(path.join(reelDir, 'app'));

  const db = freshDb('job-save');
  updateSettings(db, { risoReels: { enabled: true } }, 'test');
  const episode = insertEpisode(db, { reelRel, series: 'Test Series', number: 1, title: 'Test Episode', manifestSha: 'sha_test' });

  const opts = { _reelsRoot: reelsRoot };
  const ctx = { db, paths, getSettings: () => getSettings(db), appMods: makeAppMods(), log: () => {} };

  // Dry run required before save
  await risoFileJob({ episodeId: episode.id, mode: 'dry' }, ctx, opts);

  const result = await risoFileJob(
    { episodeId: episode.id, mode: 'save' },
    ctx,
    opts,
  );

  assert.ok(result.contentId, 'contentId present');
  assert.ok(result.renderId, 'renderId present');
  assert.ok(result.versionId, 'versionId present');
  assert.ok(!result.replayed, 'not a replay');

  // content_id updated on episode
  const ep2 = db.get('SELECT * FROM riso_episodes WHERE id = ?', episode.id);
  assert.equal(ep2.content_id, result.contentId, 'episode content_id updated');

  // Two step rows: dry + save (both done)
  const steps = listStepsForEpisode(db, episode.id);
  assert.ok(steps.length >= 2, 'at least dry + save steps recorded');
  assert.ok(steps.every(s => s.kind === 'file'), 'all steps are kind=file');
  assert.ok(steps.every(s => s.status === 'done'), 'all steps are done');
});

test('risoFileJob: save twice returns same IDs (fingerprint idempotency)', async (t) => {
  ensureDataDirs();
  const base = tmpDir(t);
  const { reelsRoot, reelDir, reelRel } = setupReelFolder(base);
  makeTestMp4(path.join(reelDir, 'app'));

  const db = freshDb('job-idempotent');
  updateSettings(db, { risoReels: { enabled: true } }, 'test');
  const episode = insertEpisode(db, { reelRel, series: 'Test Series', number: 1, title: 'Test Episode', manifestSha: 'sha_test' });

  const opts = { _reelsRoot: reelsRoot };
  const ctx = { db, paths, getSettings: () => getSettings(db), appMods: makeAppMods(), log: () => {} };

  // Dry run required before save
  await risoFileJob({ episodeId: episode.id, mode: 'dry' }, ctx, opts);

  const r1 = await risoFileJob({ episodeId: episode.id, mode: 'save' }, ctx, opts);
  const r2 = await risoFileJob({ episodeId: episode.id, mode: 'save' }, ctx, opts);

  assert.equal(r2.contentId, r1.contentId, 'second save: same contentId');
  assert.equal(r2.renderId, r1.renderId, 'second save: same renderId');
  // replayed can come from runImport or from the step cache
  assert.ok(r2.contentId === r1.contentId, 'same contentId on second call');

  // dry(1) + save(1) + save2 returns cached → still only dry+save steps
  const steps = listStepsForEpisode(db, episode.id);
  // step cache hit: second save re-uses done step, no new row inserted (dry + 1 save = 2 total)
  assert.ok(steps.length <= 2, 'step cache hit: no new row on second save (at most dry+save=2 steps)');
});

test('risoFileJob: guard failure records failed step, does not write content', async (t) => {
  ensureDataDirs();
  const base = tmpDir(t);
  const { reelsRoot, reelDir, reelRel } = setupReelFolder(base);

  // Create a corrupt video (not a valid mp4) to trigger guard failure
  fs.mkdirSync(path.join(reelDir, 'app'), { recursive: true });
  fs.writeFileSync(path.join(reelDir, 'app', 'final.mp4'), 'not a valid mp4 at all');

  const db = freshDb('job-guard-fail');
  updateSettings(db, { risoReels: { enabled: true } }, 'test');
  const episode = insertEpisode(db, { reelRel, series: 'Test Series', number: 1, title: 'Test Episode', manifestSha: 'sha_test' });

  // Use dry mode: guard failure is the same path; dry mode skips the dry-before-save check
  await assert.rejects(
    () => risoFileJob(
      { episodeId: episode.id, mode: 'dry' },
      { db, paths, getSettings: () => getSettings(db), appMods: makeAppMods(), log: () => {} },
      { _reelsRoot: reelsRoot },
    ),
    /nothing was filed|no video|could not measure|ffprobe|moov|Invalid data/i,
    'must reject on bad video',
  );

  assert.equal(db.all('SELECT id FROM content_items').length, 0, 'no content after guard failure');

  // A failed step row is written
  const steps = listStepsForEpisode(db, episode.id);
  assert.equal(steps.length, 1, 'one failed step recorded');
  assert.equal(steps[0].status, 'failed', 'step status is failed');
});

test('risoFileJob: injected addVersion failure leaves no rows, no stray files', async (t) => {
  ensureDataDirs();
  const base = tmpDir(t);
  const { reelsRoot, reelDir, reelRel } = setupReelFolder(base);
  makeTestMp4(path.join(reelDir, 'app'));

  const db = freshDb('job-inject-fail');
  updateSettings(db, { risoReels: { enabled: true } }, 'test');
  const episode = insertEpisode(db, { reelRel, series: 'Test Series', number: 1, title: 'Test Episode', manifestSha: 'sha_test' });

  // Seed a dry step (the test is about addVersion failure, not dry-before-save)
  seedDryStep(db, episode.id, MINIMAL_DEF, MINIMAL_CLIPS, reelDir);

  const appMods = {
    ...makeAppMods(),
    addVersion: () => { throw new Error('injected failure in addVersion'); },
  };

  const contentsBefore = fs.readdirSync(paths.media).length;

  await assert.rejects(
    () => risoFileJob(
      { episodeId: episode.id, mode: 'save' },
      { db, paths, getSettings: () => getSettings(db), appMods, log: () => {} },
      { _reelsRoot: reelsRoot },
    ),
    /nothing was filed/,
    'must reject with nothing was filed',
  );

  assert.equal(db.all('SELECT id FROM content_items').length, 0);
  assert.equal(db.all('SELECT id FROM renders').length, 0);
  assert.equal(fs.readdirSync(paths.media).length, contentsBefore, 'no stray media dirs');

  // The last step row is the failed save step (dry step was seeded before)
  const steps = listStepsForEpisode(db, episode.id);
  assert.ok(steps.length >= 1, 'at least one step recorded');
  const failedStep = steps.find(s => s.status === 'failed');
  assert.ok(failedStep, 'a failed step was recorded');
});

test('risoFileJob: not-importable state refuses save, records failed step', async (t) => {
  ensureDataDirs();
  const base = tmpDir(t);
  const { reelsRoot, reelDir, reelRel } = setupReelFolder(base);
  makeTestMp4(path.join(reelDir, 'app'));

  const db = freshDb('job-notimport');
  updateSettings(db, { risoReels: { enabled: true } }, 'test');
  const episode = insertEpisode(db, { reelRel, series: 'Test Series', number: 1, title: 'Test Episode', manifestSha: 'sha_test' });

  const item = createContentItem(db, { title: 'Published', pillar: 'tutorial', language: 'hinglish', state: 'idea' });
  db.run("UPDATE content_items SET state = 'published' WHERE id = ?", item.id);
  // Write CONTENT_ID into import_def to target this item
  const def = { ...MINIMAL_DEF, CONTENT_ID: item.id };
  fs.writeFileSync(path.join(reelDir, 'import', 'import_def.json'), JSON.stringify(def));

  // Seed a done dry step for this modified def (bypasses dry-before-save check so we reach the actual error)
  seedDryStep(db, episode.id, def, MINIMAL_CLIPS, reelDir);

  await assert.rejects(
    () => risoFileJob(
      { episodeId: episode.id, mode: 'save' },
      { db, paths, getSettings: () => getSettings(db), appMods: makeAppMods(), log: () => {} },
      { _reelsRoot: reelsRoot },
    ),
    /the item is published/,
  );

  const steps = listStepsForEpisode(db, episode.id);
  // seeded dry step + failed save step
  assert.ok(steps.length >= 1, 'at least one step recorded');
  const failedStep = steps.find(s => s.status === 'failed');
  assert.ok(failedStep, 'a failed save step was recorded');
});

test('risoFileJob: fails fast when episode not found', async (t) => {
  ensureDataDirs();
  const base = tmpDir(t);
  const { reelsRoot } = setupReelFolder(base);
  const db = freshDb('job-no-episode');

  await assert.rejects(
    () => risoFileJob(
      { episodeId: 'ep_nonexistent', mode: 'dry' },
      { db, paths, getSettings: () => getSettings(db), appMods: makeAppMods(), log: () => {} },
      { _reelsRoot: reelsRoot },
    ),
    /episode not found/i,
    'must reject with episode not found',
  );
});

test('risoFileJob: fails fast when video not found at app/final.mp4', async (t) => {
  ensureDataDirs();
  const base = tmpDir(t);
  const { reelsRoot, reelRel } = setupReelFolder(base);
  // No app/final.mp4 created

  const db = freshDb('job-no-video');
  updateSettings(db, { risoReels: { enabled: true } }, 'test');
  const episode = insertEpisode(db, { reelRel, series: 'Test Series', number: 1, title: 'Test Episode', manifestSha: 'sha_test' });

  await assert.rejects(
    () => risoFileJob(
      { episodeId: episode.id, mode: 'dry' },
      { db, paths, getSettings: () => getSettings(db), appMods: makeAppMods(), log: () => {} },
      { _reelsRoot: reelsRoot },
    ),
    /video not found|no video/i,
    'must reject when video missing',
  );
});

// ---- Gap 1: DB snapshot helpers and tests ----

/**
 * Compute the same baseKey the job uses: sha256(def + clips + timeline + videoSha).
 * videoSha is the hex sha256 of the video file bytes.
 */
function computeBaseKey(def, clipsRaw, timeline, videoSha) {
  return createHash('sha256')
    .update(JSON.stringify(def) + JSON.stringify(clipsRaw) + JSON.stringify(timeline) + videoSha, 'utf8')
    .digest('hex');
}

/**
 * Compute sha256 of a file synchronously (mirrors what sha256File does).
 */
function sha256FileSync(filePath) {
  const bytes = fs.readFileSync(filePath);
  return createHash('sha256').update(bytes).digest('hex');
}

/**
 * Seed a done dry step in the DB so the dry-before-save check passes.
 * Uses insertStep + updateStep (same functions the job uses).
 * reelDir is used to compute the video sha from app/final.mp4.
 */
function seedDryStep(db, episodeId, def, clipsRaw, reelDir) {
  const videoSha = sha256FileSync(path.join(reelDir, 'app', 'final.mp4'));
  const baseKey = computeBaseKey(def, clipsRaw, MINIMAL_TIMELINE, videoSha);
  const nonce = new Date().toISOString();
  const inputKey = createHash('sha256').update(baseKey + nonce, 'utf8').digest('hex');
  const step = insertStep(db, { episodeId, kind: 'file', status: 'running', inputKey });
  return updateStep(db, step.id, {
    status: 'done',
    resultJson: { dryRun: true, guards: [], baseKey },
  });
}

// ---- Gap 1 tests: DB snapshot before save ----

test('risoFileJob: snapshot is called before save (gap 1)', async (t) => {
  ensureDataDirs();
  const base = tmpDir(t);
  const { reelsRoot, reelDir, reelRel } = setupReelFolder(base);
  makeTestMp4(path.join(reelDir, 'app'));

  const db = freshDb('job-snapshot-called');
  updateSettings(db, { risoReels: { enabled: true } }, 'test');
  const episode = insertEpisode(db, { reelRel, series: 'Test Series', number: 1, title: 'Test Episode', manifestSha: 'sha_test' });

  // Seed a dry step so dry-before-save check passes
  seedDryStep(db, episode.id, MINIMAL_DEF, MINIMAL_CLIPS, reelDir);

  const backupCalls = [];
  const appMods = {
    ...makeAppMods(),
    createBackup: async (dbArg, opts) => { backupCalls.push({ dbArg, opts }); },
  };

  await risoFileJob(
    { episodeId: episode.id, mode: 'save' },
    { db, paths, getSettings: () => getSettings(db), appMods, log: () => {} },
    { _reelsRoot: reelsRoot },
  );

  assert.equal(backupCalls.length, 1, 'createBackup called exactly once before save');
});

test('risoFileJob: snapshot failure refuses save (gap 1)', async (t) => {
  ensureDataDirs();
  const base = tmpDir(t);
  const { reelsRoot, reelDir, reelRel } = setupReelFolder(base);
  makeTestMp4(path.join(reelDir, 'app'));

  const db = freshDb('job-snapshot-fail');
  updateSettings(db, { risoReels: { enabled: true } }, 'test');
  const episode = insertEpisode(db, { reelRel, series: 'Test Series', number: 1, title: 'Test Episode', manifestSha: 'sha_test' });

  seedDryStep(db, episode.id, MINIMAL_DEF, MINIMAL_CLIPS, reelDir);

  const appMods = {
    ...makeAppMods(),
    createBackup: async () => { throw new Error('disk full, backup failed'); },
  };

  await assert.rejects(
    () => risoFileJob(
      { episodeId: episode.id, mode: 'save' },
      { db, paths, getSettings: () => getSettings(db), appMods, log: () => {} },
      { _reelsRoot: reelsRoot },
    ),
    /back up|backup|disk full/i,
    'save must be refused when snapshot fails',
  );

  // No content item written
  assert.equal(db.all('SELECT id FROM content_items').length, 0, 'no content item on backup failure');
});

// ---- Gap 2 tests: dry-before-save ----

test('risoFileJob: save without prior dry step → refuses with 409 message (gap 2)', async (t) => {
  ensureDataDirs();
  const base = tmpDir(t);
  const { reelsRoot, reelDir, reelRel } = setupReelFolder(base);
  makeTestMp4(path.join(reelDir, 'app'));

  const db = freshDb('job-no-dry');
  updateSettings(db, { risoReels: { enabled: true } }, 'test');
  const episode = insertEpisode(db, { reelRel, series: 'Test Series', number: 1, title: 'Test Episode', manifestSha: 'sha_test' });

  // No dry step seeded — save must refuse
  await assert.rejects(
    () => risoFileJob(
      { episodeId: episode.id, mode: 'save' },
      { db, paths, getSettings: () => getSettings(db), appMods: makeAppMods(), log: () => {} },
      { _reelsRoot: reelsRoot },
    ),
    /check first|run a check|dry run required|pass.*guard/i,
    'save must refuse when no dry step exists',
  );

  assert.equal(db.all('SELECT id FROM content_items').length, 0, 'no content written on dry-required rejection');
});

test('risoFileJob: dry then save succeeds (gap 2)', async (t) => {
  ensureDataDirs();
  const base = tmpDir(t);
  const { reelsRoot, reelDir, reelRel } = setupReelFolder(base);
  makeTestMp4(path.join(reelDir, 'app'));

  const db = freshDb('job-dry-then-save');
  updateSettings(db, { risoReels: { enabled: true } }, 'test');
  const episode = insertEpisode(db, { reelRel, series: 'Test Series', number: 1, title: 'Test Episode', manifestSha: 'sha_test' });

  const opts = { _reelsRoot: reelsRoot };
  const ctx = { db, paths, getSettings: () => getSettings(db), appMods: makeAppMods(), log: () => {} };

  // Step 1: dry run
  const dryResult = await risoFileJob({ episodeId: episode.id, mode: 'dry' }, ctx, opts);
  assert.ok(dryResult.dryRun === true, 'dry result has dryRun flag');
  assert.ok(typeof dryResult.baseKey === 'string', 'dry result carries baseKey');

  // Step 2: save run (must succeed because dry was done)
  const saveResult = await risoFileJob({ episodeId: episode.id, mode: 'save' }, ctx, opts);
  assert.ok(saveResult.contentId, 'save succeeds after dry');
});

test('risoFileJob: inputs changed after dry → save refused (gap 2)', async (t) => {
  ensureDataDirs();
  const base = tmpDir(t);
  const { reelsRoot, reelDir, reelRel } = setupReelFolder(base);
  makeTestMp4(path.join(reelDir, 'app'));

  const db = freshDb('job-stale-dry');
  updateSettings(db, { risoReels: { enabled: true } }, 'test');
  const episode = insertEpisode(db, { reelRel, series: 'Test Series', number: 1, title: 'Test Episode', manifestSha: 'sha_test' });

  const opts = { _reelsRoot: reelsRoot };
  const ctx = { db, paths, getSettings: () => getSettings(db), appMods: makeAppMods(), log: () => {} };

  // Step 1: dry run with original files
  await risoFileJob({ episodeId: episode.id, mode: 'dry' }, ctx, opts);

  // Step 2: change the import_def.json to simulate input change
  const defPath = path.join(reelDir, 'import', 'import_def.json');
  const modifiedDef = { ...MINIMAL_DEF, NOTE: 'CHANGED AFTER DRY RUN - different inputs' };
  fs.writeFileSync(defPath, JSON.stringify(modifiedDef));

  // Step 3: save must refuse because inputs changed (no dry done for this new content)
  await assert.rejects(
    () => risoFileJob({ episodeId: episode.id, mode: 'save' }, ctx, opts),
    /check first|run a check|dry run required|pass.*guard/i,
    'save must refuse when inputs changed after dry',
  );
});

// ---- Item 1: baseKey must include stage/timeline.json + video sha256 ----

test('risoFileJob: timeline change after dry → save refused (item 1)', async (t) => {
  ensureDataDirs();
  const base = tmpDir(t);
  const { reelsRoot, reelDir, reelRel } = setupReelFolder(base);
  makeTestMp4(path.join(reelDir, 'app'));

  const db = freshDb('job-timeline-change');
  updateSettings(db, { risoReels: { enabled: true } }, 'test');
  const episode = insertEpisode(db, { reelRel, series: 'Test Series', number: 1, title: 'Test Episode', manifestSha: 'sha_test' });

  const opts = { _reelsRoot: reelsRoot };
  const ctx = { db, paths, getSettings: () => getSettings(db), appMods: makeAppMods(), log: () => {} };

  // Dry run passes with original timeline
  await risoFileJob({ episodeId: episode.id, mode: 'dry' }, ctx, opts);

  // Change timeline.json — base inputs change
  const tlPath = path.join(reelDir, 'stage', 'timeline.json');
  fs.writeFileSync(tlPath, JSON.stringify({ ...MINIMAL_TIMELINE, dur: 4.0 }));

  // Save must refuse because timeline changed and no new dry run was done
  await assert.rejects(
    () => risoFileJob({ episodeId: episode.id, mode: 'save' }, ctx, opts),
    /check first|run a check|dry run required|pass.*guard/i,
    'save must refuse when timeline.json changed after dry run',
  );
});

test('risoFileJob: video change after dry → save refused (item 1)', async (t) => {
  ensureDataDirs();
  const base = tmpDir(t);
  const { reelsRoot, reelDir, reelRel } = setupReelFolder(base);
  makeTestMp4(path.join(reelDir, 'app'));

  const db = freshDb('job-video-change');
  updateSettings(db, { risoReels: { enabled: true } }, 'test');
  const episode = insertEpisode(db, { reelRel, series: 'Test Series', number: 1, title: 'Test Episode', manifestSha: 'sha_test' });

  const opts = { _reelsRoot: reelsRoot };
  const ctx = { db, paths, getSettings: () => getSettings(db), appMods: makeAppMods(), log: () => {} };

  // Dry run passes with original video
  await risoFileJob({ episodeId: episode.id, mode: 'dry' }, ctx, opts);

  // Replace the video bytes to get a different sha256 (flip last byte so it stays a file)
  const videoPath = path.join(reelDir, 'app', 'final.mp4');
  const originalBytes = fs.readFileSync(videoPath);
  const modified = Buffer.from(originalBytes);
  modified[modified.length - 1] ^= 0x01;
  fs.writeFileSync(videoPath, modified);

  // Save must refuse because video sha changed
  await assert.rejects(
    () => risoFileJob({ episodeId: episode.id, mode: 'save' }, ctx, opts),
    /check first|run a check|dry run required|pass.*guard/i,
    'save must refuse when video file changed after dry run',
  );
});

// ---- Item 2: PAGES path security validation ----

function makeEpisodeWithPages(base, pagesEntry) {
  const { reelsRoot, reelDir, reelRel } = setupReelFolder(base);
  makeTestMp4(path.join(reelDir, 'app'));
  // Write a def with the given PAGES entry
  const def = { ...MINIMAL_DEF, PAGES: [pagesEntry] };
  fs.writeFileSync(path.join(reelDir, 'import', 'import_def.json'), JSON.stringify(def));
  return { reelsRoot, reelDir, reelRel };
}

test('risoFileJob: PAGES with absolute path → refused before fs access (item 2)', async (t) => {
  ensureDataDirs();
  const base = tmpDir(t);
  const { reelsRoot, reelRel } = makeEpisodeWithPages(base, ['/absolute/screenshot.png', 'https://ex.com', 'example.com']);

  const db = freshDb('job-pages-abs');
  updateSettings(db, { risoReels: { enabled: true } }, 'test');
  const episode = insertEpisode(db, { reelRel, series: 'Test Series', number: 1, title: 'Test', manifestSha: 'sha_test' });

  await assert.rejects(
    () => risoFileJob({ episodeId: episode.id, mode: 'dry' },
      { db, paths, getSettings: () => getSettings(db), appMods: makeAppMods(), log: () => {} },
      { _reelsRoot: reelsRoot }),
    /absolute|relative path|PAGES/i,
    'absolute PAGES path must be refused',
  );
});

test('risoFileJob: PAGES with drive path C:/ → refused (item 2)', async (t) => {
  ensureDataDirs();
  const base = tmpDir(t);
  const { reelsRoot, reelRel } = makeEpisodeWithPages(base, ['C:/some/screenshot.png', 'https://ex.com', 'example.com']);

  const db = freshDb('job-pages-drive');
  updateSettings(db, { risoReels: { enabled: true } }, 'test');
  const episode = insertEpisode(db, { reelRel, series: 'Test Series', number: 1, title: 'Test', manifestSha: 'sha_test' });

  await assert.rejects(
    () => risoFileJob({ episodeId: episode.id, mode: 'dry' },
      { db, paths, getSettings: () => getSettings(db), appMods: makeAppMods(), log: () => {} },
      { _reelsRoot: reelsRoot }),
    /drive.*path|absolute|relative path|PAGES/i,
    'drive path PAGES must be refused',
  );
});

test('risoFileJob: PAGES with UNC path → refused without fs access (item 2)', async (t) => {
  ensureDataDirs();
  const base = tmpDir(t);
  const { reelsRoot, reelRel } = makeEpisodeWithPages(base, ['\\\\host\\share\\a.png', 'https://ex.com', 'example.com']);

  const db = freshDb('job-pages-unc');
  updateSettings(db, { risoReels: { enabled: true } }, 'test');
  const episode = insertEpisode(db, { reelRel, series: 'Test Series', number: 1, title: 'Test', manifestSha: 'sha_test' });

  await assert.rejects(
    () => risoFileJob({ episodeId: episode.id, mode: 'dry' },
      { db, paths, getSettings: () => getSettings(db), appMods: makeAppMods(), log: () => {} },
      { _reelsRoot: reelsRoot }),
    /UNC|path|PAGES/i,
    'UNC PAGES path must be refused without touching the network',
  );
});

test('risoFileJob: PAGES with path traversal ../x.png → refused (item 2)', async (t) => {
  ensureDataDirs();
  const base = tmpDir(t);
  const { reelsRoot, reelRel } = makeEpisodeWithPages(base, ['../outside.png', 'https://ex.com', 'example.com']);

  const db = freshDb('job-pages-traverse');
  updateSettings(db, { risoReels: { enabled: true } }, 'test');
  const episode = insertEpisode(db, { reelRel, series: 'Test Series', number: 1, title: 'Test', manifestSha: 'sha_test' });

  await assert.rejects(
    () => risoFileJob({ episodeId: episode.id, mode: 'dry' },
      { db, paths, getSettings: () => getSettings(db), appMods: makeAppMods(), log: () => {} },
      { _reelsRoot: reelsRoot }),
    /escape|path.*outside|PAGES|not found/i,
    'path traversal in PAGES must be refused',
  );
});

test('risoFileJob: PAGES with non-png extension → refused (item 2)', async (t) => {
  ensureDataDirs();
  const base = tmpDir(t);
  const { reelsRoot, reelRel } = makeEpisodeWithPages(base, ['pages/screen.txt', 'https://ex.com', 'example.com']);

  const db = freshDb('job-pages-txt');
  updateSettings(db, { risoReels: { enabled: true } }, 'test');
  const episode = insertEpisode(db, { reelRel, series: 'Test Series', number: 1, title: 'Test', manifestSha: 'sha_test' });

  await assert.rejects(
    () => risoFileJob({ episodeId: episode.id, mode: 'dry' },
      { db, paths, getSettings: () => getSettings(db), appMods: makeAppMods(), log: () => {} },
      { _reelsRoot: reelsRoot }),
    /\.png|extension|PAGES/i,
    'non-png PAGES file must be refused',
  );
});

// ---- Item 4: DISCLOSURE_FLAGS must not turn off default-true disclosures ----

test('risoFileJob: DISCLOSURE_FLAGS.syntheticVoice=false → refused (item 4)', async (t) => {
  ensureDataDirs();
  const base = tmpDir(t);
  const { reelsRoot, reelDir, reelRel } = setupReelFolder(base);
  makeTestMp4(path.join(reelDir, 'app'));

  const def = { ...MINIMAL_DEF, DISCLOSURE_FLAGS: { syntheticVoice: false } };
  fs.writeFileSync(path.join(reelDir, 'import', 'import_def.json'), JSON.stringify(def));

  const db = freshDb('job-discl-false');
  updateSettings(db, { risoReels: { enabled: true } }, 'test');
  const episode = insertEpisode(db, { reelRel, series: 'Test Series', number: 1, title: 'Test Episode', manifestSha: 'sha_test' });

  await assert.rejects(
    () => risoFileJob({ episodeId: episode.id, mode: 'dry' },
      { db, paths, getSettings: () => getSettings(db), appMods: makeAppMods(), log: () => {} },
      { _reelsRoot: reelsRoot }),
    /syntheticVoice|disclosure.*false|cannot be set to false|always true/i,
    'DISCLOSURE_FLAGS.syntheticVoice=false must be refused',
  );
});

// ---- Item 9: ASK_AGAIN_ONLY must have a riso.file retry message ----

test('risoFileJob: saved again after its film was deleted from the computer, the reel comes in as a new video', async (t) => {
  ensureDataDirs();
  const base = tmpDir(t);
  const { reelsRoot, reelDir, reelRel } = setupReelFolder(base);
  makeTestMp4(path.join(reelDir, 'app'));
  const db = freshDb('job-film-gone');
  updateSettings(db, { risoReels: { enabled: true } }, 'test');
  const episode = insertEpisode(db, { reelRel, series: 'Test Series', number: 1, title: 'Test Episode', manifestSha: 'sha_test' });
  const ctx = { db, paths, getSettings: () => getSettings(db), appMods: makeAppMods(), log: () => {} };
  const go = (mode) => risoFileJob({ episodeId: episode.id, mode }, ctx, { _reelsRoot: reelsRoot });
  const film = (r) => db.get('SELECT video_path AS f FROM renders WHERE id = ?', r.renderId).f;

  await go('dry');
  const first = await go('save');
  assert.equal((await go('save')).renderId, first.renderId, 'with its film here a second save is the same video');
  fs.unlinkSync(film(first));
  await go('dry');
  const again = await go('save');
  assert.notEqual(again.contentId, first.contentId);
  assert.equal(fs.existsSync(film(again)), true);
  assert.equal(db.get('SELECT content_id AS id FROM riso_episodes WHERE id = ?', episode.id).id, again.contentId, 'the reel points at the video that has its film');
  assert.equal((await go('save')).renderId, again.renderId);
});

test('queue: riso.file has an ASK_AGAIN_ONLY retry message (item 9)', async () => {
  const { ASK_AGAIN_ONLY } = await import('../src/jobs/queue.js');
  assert.ok(
    'riso.file' in ASK_AGAIN_ONLY,
    'riso.file must be in ASK_AGAIN_ONLY with a retry message',
  );
  assert.ok(
    typeof ASK_AGAIN_ONLY['riso.file'] === 'string' && ASK_AGAIN_ONLY['riso.file'].length > 0,
    'riso.file retry message must be a non-empty string',
  );
});
