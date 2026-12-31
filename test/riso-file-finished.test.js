// Tests for src/riso/file/import-finished.js (Phase 2A library)
// Tests: save-twice → same IDs, injected failure → no rows/files, refused states.
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/riso-file-finished.test.js
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { freshDb } from './helpers.js';
import { paths, ensureDataDirs } from '../src/config.js';
import { getSettings } from '../src/core/settings.js';
import { createContentItem, addVersion } from '../src/content/store.js';
import { validatePackage } from '../src/content/package-schema.js';
import { withDelivery } from '../src/content/delivery.js';
import { transition } from '../src/content/states.js';
import { probe } from '../src/media/ffmpeg.js';
import { toSrt, toVtt } from '../src/media/captions.js';
import { canonicalJson, newId, nowIso, sha256, sha256File } from '../src/core/util.js';
import { runImport, NOT_IMPORTABLE } from '../src/riso/file/import-finished.js';

// --- Helpers ---

/** Create a minimal valid test MP4 (1080x1920 H.264 yuv420p 30fps, AAC 48kHz, moov-first). */
function makeTestVideo(dir) {
  const mp4 = path.join(dir, 'test.mp4');
  const r = spawnSync('ffmpeg', [
    '-v', 'error', '-y',
    '-f', 'lavfi', '-i', 'color=black:s=1080x1920:r=30',
    '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo',
    '-t', '2',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-preset', 'ultrafast',
    '-c:a', 'aac',
    '-movflags', '+faststart',
    mp4,
  ], { encoding: 'utf8' });
  if (r.status !== 0 || !fs.existsSync(mp4)) {
    throw new Error(`ffmpeg failed to make test video: ${r.stderr?.slice(0, 300)}`);
  }
  return mp4;
}

// Visual that satisfies the app's visualSchema discriminatedUnion
const TEST_VISUAL = { type: 'title', kicker: 'Test', headline: 'Test scene' };

/** Build a minimal valid import spec for a given video path and content. */
async function makeSpec(videoPath, { contentId } = {}) {
  const probed = await probe(videoPath);
  const v = probed.streams.find((s) => s.codec_type === 'video') ?? {};
  const seconds = Number(probed.format?.duration ?? v.duration ?? 2);
  const videoSha = await sha256File(videoPath);

  // 3 scenes required by package-schema.js; each narration must match caption words.
  const spoken = 'test narration spoken words here';
  const scenes = [
    { id: 'sc1', role: 'hook', narration: 'test narration', visual: TEST_VISUAL },
    { id: 'sc2', role: 'explanation', narration: 'spoken words', visual: TEST_VISUAL },
    { id: 'sc3', role: 'cta', narration: 'here', visual: { type: 'cta', headline: 'CTA', sub: 'sub' } },
  ];
  const pkg = {
    schemaVersion: 1,
    topic: {
      title: 'Test video',
      pillar: 'tutorial',
      series: 'Test',
      audience: 'developers',
      problem: 'Need to understand AI',
      question: 'How does AI work?',
      takeaway: 'AI uses patterns',
    },
    language: 'hinglish',
    hooks: [
      { text: 'Hook A', angle: 'question', rationale: 'why A' },
      { text: 'Hook B', angle: 'outcome', rationale: 'why B' },
      { text: 'Hook C', angle: 'myth', rationale: 'why C' },
    ],
    recommendedHook: 0,
    hookRationale: 'brand-first',
    scenes,
    demo: { required: false, instructions: [] },
    cta: { text: 'Comment!', action: 'comment' },
    cover: { text: 'Test cover' },
    sources: [{ id: 's1', url: 'https://example.com/', publisher: 'Example', title: 'Example source', publishedAt: null, retrievedAt: null, evidenceId: null, verifiedAt: null, linkTrusted: true }],
    claims: [{ id: 'c1', type: 'confirmed_fact', sourceIds: ['s1'], text: 'A fact.' }],
    disclosures: { syntheticVoice: true, aiGeneratedVisuals: false, illustrativeVisuals: true, syntheticPresenter: false, aiTwin: false, syntheticVideo: false, virtualBackground: false, stockFootage: 'None', sponsorship: null, notes: ['Voice note.', 'Music note.'] },
    platforms: {
      youtube: { title: 'Test', description: 'No chapters.', tags: ['ai'], containsSyntheticMedia: true },
      instagram: { caption: 'Caption #AITest', hashtags: ['#AITest'], isAiGenerated: true },
    },
    presenter: { mode: 'none', assetId: null, focusY: 0.4 },
    timeSensitive: false,
    experiment: null,
    generation: { method: 'manual', provider: 'claude-code', model: null },
  };

  // 3 caption cues mapping to 3 scenes, covering the full duration
  const dur3 = seconds / 3;
  const timeline = {
    schemaVersion: 1,
    videoSha256: videoSha,
    fps: 30,
    durationS: seconds,
    scenes: [
      { sceneId: 'sc1', start: 0, end: dur3 },
      { sceneId: 'sc2', start: dur3, end: dur3 * 2 },
      { sceneId: 'sc3', start: dur3 * 2, end: seconds },
    ],
    captions: [
      { start: 0, end: dur3, words: [{ text: 'test', start: 0.05 }, { text: 'narration', start: dur3 * 0.4 }] },
      { start: dur3, end: dur3 * 2, words: [{ text: 'spoken', start: dur3 + 0.05 }, { text: 'words', start: dur3 * 1.4 }] },
      { start: dur3 * 2, end: seconds, words: [{ text: 'here', start: dur3 * 2 + 0.05 }] },
    ],
  };

  const spec = {
    spoken: 'test narration spoken words here',
    video: videoPath,
    srt: null,
    coverAt: 0.5,
    ttsProvider: 'indicf5-clone',
    timeline,
    captionCues: 1,
    timingNote: 'unit test',
    how: 'unit test',
    note: 'unit test note',
    costUsd: 0,
    assets: [{ kind: 'tts_voice', name: 'AI clone', origin: 'generated', license: 'MIT', usage_rights: 'owned', voice_source: 'own_clone', voice_consent: true }],
    pages: [],
    package: pkg,
  };

  if (contentId) spec.contentId = contentId;
  return spec;
}

/** Minimal validateImportTimeline for tests (returns the timeline unchanged, with captions shaped for runImport). */
function testValidateImportTimeline(timeline) {
  if (!timeline) return null;
  // Return the same captions array the test spec already has in the right shape
  return {
    ...timeline,
    captions: (timeline.captions ?? []).map((cue) => ({
      start: cue.start,
      end: cue.end,
      words: cue.words,
    })),
  };
}

/** Build the appMods object needed by runImport. */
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
    validateImportTimeline: testValidateImportTimeline,
    ensureDataDirs,
  };
}

// --- Tests ---

test('NOT_IMPORTABLE contains published, uploading, cancelled', () => {
  assert.ok(NOT_IMPORTABLE.has('published'));
  assert.ok(NOT_IMPORTABLE.has('uploading'));
  assert.ok(NOT_IMPORTABLE.has('cancelled'));
  assert.ok(!NOT_IMPORTABLE.has('review_required'));
  assert.ok(!NOT_IMPORTABLE.has('scripted'));
});

test('dry run: returns dryRun:true without writing to db', async (t) => {
  ensureDataDirs();
  const tmpDir = fs.mkdtempSync(path.join(paths.tmp, 'test-dry-'));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));
  const mp4 = makeTestVideo(tmpDir);
  const db = freshDb('finished-dry');
  const spec = await makeSpec(mp4);
  const appMods = makeAppMods();

  const result = await runImport(spec, { db, paths, appMods, mode: 'dry', log: () => {} });
  assert.equal(result.dryRun, true);
  assert.ok(result.guards, 'guards array present');

  // Nothing should be in the database
  const rows = db.all('SELECT id FROM content_items');
  assert.equal(rows.length, 0, 'no content items written in dry run');
});

test('dry run: refused state check prevents filing a published item', async (t) => {
  ensureDataDirs();
  const tmpDir = fs.mkdtempSync(path.join(paths.tmp, 'test-refused-'));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));
  const mp4 = makeTestVideo(tmpDir);
  const db = freshDb('finished-refused');

  // Create a content item in 'published' state
  ensureDataDirs();
  const item = createContentItem(db, { title: 'Published item', pillar: 'AI explainer', language: 'hinglish', state: 'idea' });
  // Force it to published state directly (bypass normal transitions for the test)
  db.run("UPDATE content_items SET state = 'published' WHERE id = ?", item.id);

  const spec = await makeSpec(mp4, { contentId: item.id });
  const appMods = makeAppMods();

  await assert.rejects(
    () => runImport(spec, { db, paths, appMods, mode: 'dry', log: () => {} }),
    /the item is published/,
    'published item must be refused',
  );
});

test('save: same input twice returns same IDs', async (t) => {
  ensureDataDirs();
  const tmpDir = fs.mkdtempSync(path.join(paths.tmp, 'test-save-'));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));
  const mp4 = makeTestVideo(tmpDir);
  const db = freshDb('finished-save-twice');
  ensureDataDirs();
  const spec = await makeSpec(mp4);
  const appMods = makeAppMods();
  const logs = [];
  const log = (m) => logs.push(m);

  const r1 = await runImport(spec, { db, paths, appMods, mode: 'save', log });
  assert.ok(r1.contentId, 'first save: contentId present');
  assert.ok(r1.renderId, 'first save: renderId present');
  assert.ok(!r1.replayed, 'first save: not a replay');

  const r2 = await runImport(spec, { db, paths, appMods, mode: 'save', log });
  assert.equal(r2.contentId, r1.contentId, 'second save: same contentId');
  assert.equal(r2.renderId, r1.renderId, 'second save: same renderId');
  assert.equal(r2.versionId, r1.versionId, 'second save: same versionId');
  assert.equal(r2.replayed, true, 'second save: replayed flag set');
});

test('save: the same spec again after its film was deleted from the computer is filed anew, not answered with the empty one', async (t) => {
  ensureDataDirs();
  const tmpDir = fs.mkdtempSync(path.join(paths.tmp, 'test-gone-'));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));
  const mp4 = makeTestVideo(tmpDir);
  const db = freshDb('finished-save-gone');
  ensureDataDirs();
  const spec = await makeSpec(mp4);
  const save = () => runImport(spec, { db, paths, appMods: makeAppMods(), mode: 'save', log: () => {} });
  const film = (r) => db.get('SELECT video_path AS file FROM renders WHERE id = ?', r.renderId).file;

  const first = await save();
  fs.unlinkSync(film(first));
  const again = await save();
  assert.equal(again.replayed, false);
  assert.notEqual(again.contentId, first.contentId, 'the old video keeps its own record');
  assert.equal(fs.existsSync(film(again)), true, 'the film is here again');
  assert.equal((await save()).renderId, again.renderId, 'a third time finds the one that has its film');
});

test('save: injected failure after file copy → no rows, no stray files', async (t) => {
  ensureDataDirs();
  const tmpDir = fs.mkdtempSync(path.join(paths.tmp, 'test-fail-'));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));
  const mp4 = makeTestVideo(tmpDir);
  const db = freshDb('finished-fail');
  ensureDataDirs();
  const spec = await makeSpec(mp4);

  // Inject a failure: override addVersion to throw after file copy
  const appMods = {
    ...makeAppMods(),
    addVersion: () => { throw new Error('injected failure in transaction'); },
  };

  const contentsBefore = fs.readdirSync(paths.media).length;

  await assert.rejects(
    () => runImport(spec, { db, paths, appMods, mode: 'save', log: () => {} }),
    /nothing was filed/,
    'must reject with nothing was filed',
  );

  // No content items or renders written
  assert.equal(db.all('SELECT id FROM content_items').length, 0, 'no content items after injected failure');
  assert.equal(db.all('SELECT id FROM renders').length, 0, 'no renders after injected failure');

  // No staging dir or extra media dirs left behind
  const contentsAfter = fs.readdirSync(paths.media).length;
  assert.equal(contentsAfter, contentsBefore, 'no stray media dirs after failure');

  // No stray import-* folders in tmp
  const tmpEntries = fs.readdirSync(paths.tmp).filter((n) => n.startsWith('import-'));
  assert.equal(tmpEntries.length, 0, 'no stray staging dirs in tmp after failure');
});

test('save: not-importable state cancellation', async (t) => {
  ensureDataDirs();
  const tmpDir = fs.mkdtempSync(path.join(paths.tmp, 'test-notimport-'));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));
  const mp4 = makeTestVideo(tmpDir);
  const db = freshDb('finished-notimport');
  ensureDataDirs();

  // Create a content item in 'uploading' state
  const item = createContentItem(db, { title: 'Uploading item', pillar: 'AI explainer', language: 'hinglish', state: 'idea' });
  db.run("UPDATE content_items SET state = 'uploading' WHERE id = ?", item.id);

  const spec = await makeSpec(mp4, { contentId: item.id });
  const appMods = makeAppMods();

  await assert.rejects(
    () => runImport(spec, { db, paths, appMods, mode: 'save', log: () => {} }),
    /the item is uploading/,
  );
});

// ---- Item 8: dry mode must return guard results even when guards fail ----

/** Create a valid MP4 without -movflags +faststart so moov is after mdat. */
function makeSlowStartVideo(dir) {
  const mp4 = path.join(dir, 'slow.mp4');
  const r = spawnSync('ffmpeg', [
    '-v', 'error', '-y',
    '-f', 'lavfi', '-i', 'color=black:s=1080x1920:r=30',
    '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo',
    '-t', '2',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-preset', 'ultrafast',
    '-c:a', 'aac',
    // No -movflags +faststart → moov atom is at the end of the file (after mdat)
    mp4,
  ], { encoding: 'utf8' });
  if (r.status !== 0 || !fs.existsSync(mp4)) {
    throw new Error(`ffmpeg failed to make slow-start video: ${r.stderr?.slice(0, 300)}`);
  }
  return mp4;
}

test('dry run with failing guard: returns guards list, does not throw (item 8)', async (t) => {
  ensureDataDirs();
  const tmpDir = fs.mkdtempSync(path.join(paths.tmp, 'test-dry-fail-'));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  // A slow-start video triggers the video.faststart guard failure
  const mp4 = makeSlowStartVideo(tmpDir);
  const db = freshDb('finished-dry-fail');
  const spec = await makeSpec(mp4);
  const appMods = makeAppMods();

  // Currently throws; after the fix it should return a guards list
  const result = await runImport(spec, { db, paths, appMods, mode: 'dry', log: () => {} });

  assert.equal(result.dryRun, true, 'dryRun flag must be true even when guards fail');
  assert.ok(Array.isArray(result.guards), 'guards array must be present');
  const failedGuards = result.guards.filter((g) => g.ok === false);
  assert.ok(failedGuards.length > 0, 'at least one guard must have failed');

  // No content items written even though we returned instead of throwing
  assert.equal(db.all('SELECT id FROM content_items').length, 0, 'no content items on dry with failing guard');
});
