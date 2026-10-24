// Contract 4: synthesiseIndicF5 slices a stored voice_narration asset per scene.
// It is called by tts.js when voice.provider === 'indicf5'.
// Shape: { files: [{ sceneId, file }], provider: 'indicf5', voiceLabel, costUsd: 0, words }
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { freshDb } from './helpers.js';
import { paths } from '../src/config.js';
import { newId, nowIso, sha256File } from '../src/core/util.js';
import { ffmpeg, ffmpegVersion } from '../src/media/ffmpeg.js';
import { synthesiseIndicF5 } from '../src/media/tts-indicf5.js';

const noFfmpeg = !ffmpegVersion() && 'FFmpeg not installed';

/**
 * Write a 10 s silent WAV at 48 kHz mono.
 * Used as a stand-in for the vo.wav the kernel produces.
 */
async function makeSilentWav(dest, seconds = 10) {
  await ffmpeg([
    '-v', 'error',
    '-f', 'lavfi', '-i', `anullsrc=channel_layout=mono:sample_rate=48000:d=${seconds}`,
    '-c:a', 'pcm_s16le',
    dest,
  ]);
}

/**
 * Insert a fake voice_narration asset into the DB and write a real WAV file for it.
 * meta.scenes must cover every test scene; meta.words is optional per scene.
 */
async function insertNarrationAsset(db, { contentId, versionId, scenes, words = {} }) {
  const assetId = newId('ast');
  const destPath = path.join(paths.uploads, `${assetId}.wav`);
  fs.mkdirSync(paths.uploads, { recursive: true });
  // Make a WAV long enough to cover all scene ends.
  const totalEnd = Math.max(...scenes.map((s) => s.end ?? 0)) + 1;
  await makeSilentWav(destPath, totalEnd);
  const voSha = await sha256File(destPath);
  const meta = { versionId, scenes, words, runId: newId('run') };
  db.run(
    `INSERT INTO assets (id, kind, path, original_name, sha256, origin, license, attribution,
      usage_rights, rights_note, platforms_allowed_json, voice_consent, illustrative, privacy_checked,
      content_id, created_at, meta_json)
     VALUES (?, 'voice_narration', ?, 'vo.wav', ?, 'generated', NULL, NULL,
             'owned', NULL, '["youtube","instagram"]', 1, 0, 1, ?, ?, ?)`,
    assetId, destPath, voSha, contentId, nowIso(), JSON.stringify(meta),
  );
  return { assetId, destPath };
}

// ─── tests ───────────────────────────────────────────────────────────────────

test('synthesiseIndicF5: throws MissingRequirementError when no voice_narration asset exists', async () => {
  const db = freshDb('tts-indicf5-missing');
  const contentId = newId('cnt');
  const versionId = newId('vsn');
  const dir = path.join(paths.media, contentId, 'tts-missing');
  fs.mkdirSync(dir, { recursive: true });

  await assert.rejects(
    () => synthesiseIndicF5({
      scenes: [{ id: 's1', narration: 'Test narration.' }],
      dir,
      db,
      contentId,
      versionId,
    }),
    (err) => {
      assert.equal(err.name, 'MissingRequirementError');
      assert.match(err.message, /No IndicF5 narration/i);
      assert.match(err.hint, /Studio/i);
      return true;
    },
  );
});

test('synthesiseIndicF5: throws MissingRequirementError when asset belongs to a different version', { skip: noFfmpeg }, async () => {
  const db = freshDb('tts-indicf5-wrong-version');
  const contentId = newId('cnt');
  const versionId = newId('vsn');
  const otherVersionId = newId('vsn');  // different version
  const dir = path.join(paths.media, contentId, 'tts-wrong-vsn');
  fs.mkdirSync(dir, { recursive: true });

  // Insert asset for a different version
  await insertNarrationAsset(db, {
    contentId,
    versionId: otherVersionId,
    scenes: [{ id: 's1', start: 0, end: 3 }],
  });

  await assert.rejects(
    () => synthesiseIndicF5({
      scenes: [{ id: 's1', narration: 'Test narration.' }],
      dir,
      db,
      contentId,
      versionId,
    }),
    (err) => {
      assert.equal(err.name, 'MissingRequirementError');
      assert.match(err.message, /No IndicF5 narration/i);
      return true;
    },
  );
});

test('synthesiseIndicF5: slices WAV per scene and returns correct shape', { skip: noFfmpeg }, async () => {
  const db = freshDb('tts-indicf5-slices');
  const contentId = newId('cnt');
  const versionId = newId('vsn');
  const dir = path.join(paths.media, contentId, 'tts-slices');
  fs.mkdirSync(dir, { recursive: true });

  const metaScenes = [
    { id: 's1', start: 0.0, end: 3.5 },
    { id: 's2', start: 3.5, end: 7.2 },
    { id: 's3', start: 7.2, end: 10.0 },
  ];
  const metaWords = {
    s1: [{ text: 'Hai', start: 0.1, end: 0.5 }, { text: 'aaj', start: 0.6, end: 0.9 }],
    s2: [{ text: 'Kal', start: 0.0, end: 0.4 }],
    s3: [],
  };
  await insertNarrationAsset(db, { contentId, versionId, scenes: metaScenes, words: metaWords });

  const scenes = [
    { id: 's1', narration: 'Hai aaj.' },
    { id: 's2', narration: 'Kal.' },
    { id: 's3', narration: 'Done.' },
  ];
  const result = await synthesiseIndicF5({ scenes, dir, db, contentId, versionId });

  // Shape
  assert.equal(result.provider, 'indicf5');
  assert.equal(result.costUsd, 0);
  assert.ok(typeof result.voiceLabel === 'string' && result.voiceLabel.length > 0);

  // One file per scene
  assert.equal(result.files.length, 3);
  assert.deepEqual(result.files.map((f) => f.sceneId), ['s1', 's2', 's3']);

  // All files exist and are non-empty WAVs
  for (const { file } of result.files) {
    assert.ok(fs.existsSync(file), `Expected file to exist: ${file}`);
    assert.ok(fs.statSync(file).size > 100, `File too small: ${file}`);
    assert.ok(file.endsWith('.wav'), `Expected .wav extension: ${file}`);
  }

  // Words are passed through per scene
  assert.ok(result.words, 'words field should be present');
  assert.deepEqual(result.words.s1, metaWords.s1);
  assert.deepEqual(result.words.s2, metaWords.s2);
  assert.deepEqual(result.words.s3, metaWords.s3);
});

test('synthesiseIndicF5: partial scene list — only requested scenes are sliced', { skip: noFfmpeg }, async () => {
  const db = freshDb('tts-indicf5-partial');
  const contentId = newId('cnt');
  const versionId = newId('vsn');
  const dir = path.join(paths.media, contentId, 'tts-partial');
  fs.mkdirSync(dir, { recursive: true });

  const metaScenes = [
    { id: 's1', start: 0.0, end: 3.0 },
    { id: 's2', start: 3.0, end: 6.0 },
    { id: 's3', start: 6.0, end: 9.0 },
  ];
  await insertNarrationAsset(db, { contentId, versionId, scenes: metaScenes });

  // Only request s1 and s3, not s2
  const result = await synthesiseIndicF5({
    scenes: [
      { id: 's1', narration: 'One.' },
      { id: 's3', narration: 'Three.' },
    ],
    dir,
    db,
    contentId,
    versionId,
  });

  assert.equal(result.files.length, 2);
  assert.deepEqual(result.files.map((f) => f.sceneId), ['s1', 's3']);
});

test('synthesiseIndicF5: uses the most recent asset when multiple exist for the same version', { skip: noFfmpeg }, async () => {
  const db = freshDb('tts-indicf5-latest');
  const contentId = newId('cnt');
  const versionId = newId('vsn');
  const dir = path.join(paths.media, contentId, 'tts-latest');
  fs.mkdirSync(dir, { recursive: true });

  // Insert two assets for the same version — second one is newer
  const old = await insertNarrationAsset(db, {
    contentId,
    versionId,
    scenes: [{ id: 's1', start: 0.0, end: 2.0 }],
  });
  // Brief pause to ensure different created_at timestamps
  await new Promise((r) => setTimeout(r, 5));
  const newer = await insertNarrationAsset(db, {
    contentId,
    versionId,
    scenes: [{ id: 's1', start: 0.0, end: 3.0 }],
  });

  const result = await synthesiseIndicF5({
    scenes: [{ id: 's1', narration: 'One.' }],
    dir,
    db,
    contentId,
    versionId,
  });

  assert.equal(result.files.length, 1);
  // Newer asset's WAV should be used (not the older one)
  assert.notEqual(old.destPath, newer.destPath);
  assert.ok(result.files[0].file.startsWith(dir));
});

test('synthesiseIndicF5: works with null versionId — picks latest asset for contentId regardless of version', { skip: noFfmpeg }, async () => {
  const db = freshDb('tts-indicf5-null-vsn');
  const contentId = newId('cnt');
  const dir = path.join(paths.media, contentId, 'tts-null-vsn');
  fs.mkdirSync(dir, { recursive: true });

  // Insert asset with a specific versionId in meta; pass null as the versionId arg
  await insertNarrationAsset(db, {
    contentId,
    versionId: newId('vsn'),  // stored in meta
    scenes: [{ id: 's1', start: 0.0, end: 3.0 }],
  });

  const result = await synthesiseIndicF5({
    scenes: [{ id: 's1', narration: 'One.' }],
    dir,
    db,
    contentId,
    versionId: null,  // no version filter
  });

  assert.equal(result.files.length, 1);
  assert.equal(result.provider, 'indicf5');
});

test('synthesiseIndicF5: throws IntegrationError when WAV file is missing from disk', { skip: noFfmpeg }, async () => {
  const db = freshDb('tts-indicf5-missing-file');
  const contentId = newId('cnt');
  const versionId = newId('vsn');
  const dir = path.join(paths.media, contentId, 'tts-missing-file');
  fs.mkdirSync(dir, { recursive: true });

  // Insert asset pointing to a non-existent file
  const assetId = newId('ast');
  const missingPath = path.join(paths.uploads, `${assetId}.wav`);
  // Do NOT write the file — it should be missing
  const meta = { versionId, scenes: [{ id: 's1', start: 0.0, end: 2.0 }], words: {}, runId: newId('run') };
  db.run(
    `INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, rights_note,
       platforms_allowed_json, voice_consent, illustrative, privacy_checked, content_id, created_at, meta_json)
     VALUES (?, 'voice_narration', ?, 'vo.wav', 'abc', 'generated', 'owned', NULL,
             '["youtube"]', 1, 0, 1, ?, ?, ?)`,
    assetId, missingPath, contentId, nowIso(), JSON.stringify(meta),
  );

  await assert.rejects(
    () => synthesiseIndicF5({
      scenes: [{ id: 's1', narration: 'One.' }],
      dir,
      db,
      contentId,
      versionId,
    }),
    (err) => {
      assert.ok(['IntegrationError', 'AppError'].includes(err.name), `Expected integration error: ${err.name}`);
      assert.match(err.message, /missing from disk/i);
      return true;
    },
  );
});

test('synthesiseIndicF5: scene not found in meta throws IntegrationError', { skip: noFfmpeg }, async () => {
  const db = freshDb('tts-indicf5-missing-scene');
  const contentId = newId('cnt');
  const versionId = newId('vsn');
  const dir = path.join(paths.media, contentId, 'tts-missing-scene');
  fs.mkdirSync(dir, { recursive: true });

  // Asset has s1 only
  await insertNarrationAsset(db, {
    contentId,
    versionId,
    scenes: [{ id: 's1', start: 0.0, end: 3.0 }],
  });

  // Request s2 which doesn't exist in the narration
  await assert.rejects(
    () => synthesiseIndicF5({
      scenes: [{ id: 's2', narration: 'Missing scene.' }],
      dir,
      db,
      contentId,
      versionId,
    }),
    (err) => {
      assert.ok(['IntegrationError', 'AppError'].includes(err.name), `Expected integration error, got: ${err.name}`);
      assert.match(err.message, /s2/i);
      return true;
    },
  );
});

test('synthesiseIndicF5: meta without scenes/words keys — ?? [] and ?? {} defaults used', { skip: noFfmpeg }, async () => {
  // Covers the FALSE branches of:
  //   asset.meta.scenes ?? []  (meta has no 'scenes' key → defaults to [])
  //   asset.meta.words ?? {}   (meta has no 'words' key → defaults to {})
  const db = freshDb('tts-indicf5-no-meta-keys');
  const contentId = newId('cnt');
  const versionId = newId('vsn');
  const dir = path.join(paths.media, contentId, 'tts-no-meta-keys');
  fs.mkdirSync(dir, { recursive: true });

  // Insert asset with meta_json that has NO 'scenes' or 'words' properties
  const assetId = newId('ast');
  const destPath = path.join(paths.uploads, `${assetId}.wav`);
  fs.mkdirSync(paths.uploads, { recursive: true });
  await makeSilentWav(destPath, 3);
  const voSha = await sha256File(destPath);
  const meta = { versionId, runId: newId('run') };  // deliberately no scenes / words
  db.run(
    `INSERT INTO assets (id, kind, path, original_name, sha256, origin, license, attribution,
       usage_rights, rights_note, platforms_allowed_json, voice_consent, illustrative, privacy_checked,
       content_id, created_at, meta_json)
     VALUES (?, 'voice_narration', ?, 'vo.wav', ?, 'generated', NULL, NULL,
             'owned', NULL, '["youtube"]', 1, 0, 1, ?, ?, ?)`,
    assetId, destPath, voSha, contentId, nowIso(), JSON.stringify(meta),
  );

  // metaScenes = [] (from ?? []) → scene 's1' not found → IntegrationError
  await assert.rejects(
    () => synthesiseIndicF5({
      scenes: [{ id: 's1', narration: 'Test.' }],
      dir, db, contentId, versionId,
    }),
    (err) => {
      assert.ok(['IntegrationError', 'AppError'].includes(err.name), `Expected integration error, got: ${err.name}`);
      assert.match(err.message, /s1/i);
      return true;
    },
  );
});
