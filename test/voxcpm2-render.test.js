// TDD tests for voxcpm2 narration rendering. Run one file at a time:
//   node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-timeout=60000 test/voxcpm2-render.test.js
//
// Tests 1-6 from the fix brief; every assertion fails on the unmodified code.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { freshDb, settingsFor } from './helpers.js';
import { paths } from '../src/config.js';
import { newId, nowIso, sha256File } from '../src/core/util.js';
import { ffmpeg, ffmpegVersion } from '../src/media/ffmpeg.js';
import { synthesiseScenes } from '../src/media/tts.js';
import { synthesiseIndicF5 } from '../src/media/tts-indicf5.js';
import { renderAssets } from '../src/cloud/bundle.js';
import {
  CLOUD_TTS_ENGINES,
  assertNarrationReusable,
  assertNarrationTextUnchanged,
} from '../src/content/editor-range-preview.js';
import { creatorReviewChecks } from '../src/qc/creator-review.js';

const noFfmpeg = !ffmpegVersion() && 'FFmpeg not installed';

// ── local helpers ─────────────────────────────────────────────────────────────

async function makeSilentWav(dest, seconds = 10) {
  await ffmpeg([
    '-v', 'error',
    '-f', 'lavfi', '-i', `anullsrc=channel_layout=mono:sample_rate=48000:d=${seconds}`,
    '-c:a', 'pcm_s16le',
    dest,
  ]);
}

/** Insert a voice_narration asset with a real WAV file; uses legacy meta (no fingerprint). */
async function insertNarrationAsset(db, { contentId, versionId, scenes }) {
  const assetId = newId('ast');
  const destPath = path.join(paths.uploads, `${assetId}.wav`);
  fs.mkdirSync(paths.uploads, { recursive: true });
  const totalEnd = Math.max(...scenes.map((s) => s.end ?? 0)) + 1;
  await makeSilentWav(destPath, totalEnd);
  const voSha = await sha256File(destPath);
  const meta = { versionId, scenes, words: {}, runId: newId('run') };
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

/** Insert a minimal voice_narration row (no WAV needed; renderAssets only does a SELECT). */
function insertNarrationRow(db, contentId) {
  const id = newId('ast');
  db.run(
    `INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights,
      platforms_allowed_json, voice_consent, illustrative, privacy_checked,
      content_id, created_at, meta_json)
     VALUES (?, 'voice_narration', '/fake/vo.wav', 'vo.wav', 'abc', 'generated', 'owned',
             '["youtube"]', 1, 0, 1, ?, ?, '{}')`,
    id, contentId, nowIso(),
  );
  return id;
}

// ── 1. synthesiseScenes: voxcpm2 + stored narration → slices per scene, provider: 'voxcpm2' ──

test('synthesiseScenes: voxcpm2 engine + stored voice_narration → slices per scene, provider voxcpm2',
  { skip: noFfmpeg }, async () => {
    const db = freshDb('vox-synth-happy');
    const settings = settingsFor(db);
    const contentId = newId('cnt');
    const versionId = newId('vsn');
    const dir = path.join(paths.media, contentId, 'vox-happy');
    fs.mkdirSync(dir, { recursive: true });

    const metaScenes = [
      { id: 's1', start: 0.0, end: 3.0 },
      { id: 's2', start: 3.0, end: 6.0 },
    ];
    await insertNarrationAsset(db, { contentId, versionId, scenes: metaScenes });

    const pkg = { voice: { engine: 'voxcpm2' } };
    const scenes = [
      { id: 's1', narration: 'First scene.' },
      { id: 's2', narration: 'Second scene.' },
    ];

    const result = await synthesiseScenes({
      scenes, dir, settings, db, secrets: null, jobId: null, contentId, pkg,
    });

    assert.equal(result.provider, 'voxcpm2', 'provider must be voxcpm2');
    assert.equal(result.costUsd, 0);
    assert.equal(result.files.length, 2);
    assert.deepEqual(result.files.map((f) => f.sceneId), ['s1', 's2']);
    for (const { file } of result.files) {
      assert.ok(fs.existsSync(file), `expected file to exist: ${file}`);
      assert.ok(file.endsWith('.wav'), 'expected .wav extension');
    }
  });

// ── 2. synthesiseIndicF5 engine=voxcpm2, no asset → simple English error, hint names "AI voice video" ──

test('synthesiseIndicF5: engine voxcpm2, no stored narration → MissingRequirementError with simple English; no "IndicF5"/"Poori"; hint names "AI voice video"', async () => {
  const db = freshDb('vox-missing');
  const contentId = newId('cnt');
  const versionId = newId('vsn');
  const dir = path.join(paths.media, contentId, 'vox-missing');
  fs.mkdirSync(dir, { recursive: true });

  await assert.rejects(
    () => synthesiseIndicF5({
      scenes: [{ id: 's1', narration: 'Test.' }],
      dir, db, contentId, versionId,
      engine: 'voxcpm2',
    }),
    (err) => {
      assert.equal(err.name, 'MissingRequirementError', `expected MissingRequirementError, got ${err.name}: ${err.message}`);
      assert.doesNotMatch(err.message, /IndicF5/i, `message must not mention IndicF5 for voxcpm2: "${err.message}"`);
      assert.doesNotMatch(err.message, /Poori/i, `message must not mention Poori for voxcpm2: "${err.message}"`);
      assert.doesNotMatch(err.message, /Uploaded narration/i, `message must not say "Uploaded narration": "${err.message}"`);
      assert.match(err.hint, /AI voice video/i, `hint must name "AI voice video": "${err.hint}"`);
      return true;
    },
  );
});

// ── 3. indicf5 backward compat: message still matches /No IndicF5 narration/ (no regression) ──

test('synthesiseIndicF5: indicf5 (default engine), no stored narration → message still /No IndicF5 narration/', async () => {
  const db = freshDb('vox-indicf5-unchanged');
  const contentId = newId('cnt');
  const versionId = newId('vsn');
  const dir = path.join(paths.media, contentId, 'vox-indicf5-compat');
  fs.mkdirSync(dir, { recursive: true });

  await assert.rejects(
    () => synthesiseIndicF5({
      scenes: [{ id: 's1', narration: 'Test.' }],
      dir, db, contentId, versionId,
      // no engine param → defaults to indicf5
    }),
    (err) => {
      assert.equal(err.name, 'MissingRequirementError');
      assert.match(err.message, /No IndicF5 narration/i, `expected "No IndicF5 narration" in: "${err.message}"`);
      return true;
    },
  );
});

// ── 4. renderAssets: voxcpm2 package includes voice_narration in the cloud bundle ──────────

test('renderAssets: voxcpm2 engine includes voice_narration asset', () => {
  const db = freshDb('vox-bundle');
  const settings = settingsFor(db);
  const contentId = newId('cnt');
  const pkg = { voice: { engine: 'voxcpm2' } };

  const assetId = insertNarrationRow(db, contentId);
  const rows = renderAssets(db, settings, contentId, pkg);
  assert.ok(rows.some((r) => r.id === assetId),
    `voice_narration asset must be included for voxcpm2; got ids: ${rows.map((r) => r.id).join(', ')}`);
});

// ── 5. range preview: voxcpm2 refused like indicf5 ───────────────────────────────────────

test('CLOUD_TTS_ENGINES includes voxcpm2', () => {
  assert.ok(CLOUD_TTS_ENGINES instanceof Set, 'CLOUD_TTS_ENGINES must be a Set');
  assert.ok(CLOUD_TTS_ENGINES.has('voxcpm2'), 'voxcpm2 must be in CLOUD_TTS_ENGINES');
});

test('assertNarrationReusable: voxcpm2 with no narration asset → conflict', () => {
  const db = freshDb('vox-reusable-no-asset');
  const settings = settingsFor(db);
  const contentId = newId('cnt');
  const pkg = { voice: { engine: 'voxcpm2' } };

  assert.throws(
    () => assertNarrationReusable(db, contentId, settings, pkg),
    (err) => {
      assert.equal(err.code, 'conflict', `expected conflict error, got: ${err.code}`);
      assert.match(err.message, /Run a full render first/i);
      return true;
    },
  );
});

test('assertNarrationReusable: voxcpm2 with existing voice_narration asset → passes', () => {
  const db = freshDb('vox-reusable-with-asset');
  const settings = settingsFor(db);
  const contentId = newId('cnt');
  const pkg = { voice: { engine: 'voxcpm2' } };
  insertNarrationRow(db, contentId);

  assert.doesNotThrow(() => assertNarrationReusable(db, contentId, settings, pkg));
});

test('assertNarrationTextUnchanged: voxcpm2 always refuses (fingerprint covers whole video, range subset cannot match)', () => {
  const db = freshDb('vox-text-unchanged');
  const settings = settingsFor(db);
  const pkg = { voice: { engine: 'voxcpm2' } };
  const versionPkg = { scenes: [{ id: 's1', narration: 'Old text.' }] };

  assert.throws(
    () => assertNarrationTextUnchanged(versionPkg, pkg, settings, pkg, 0, 0),
    (err) => {
      assert.equal(err.code, 'conflict', `expected conflict, got ${err.code}: ${err.message}`);
      assert.match(err.message, /Run a full render first/i);
      return true;
    },
  );
});

test('synthesiseScenes: isRange=true with voxcpm2 → conflict (belt-and-suspenders guard in tts.js)', async () => {
  const db = freshDb('vox-range-guard');
  const settings = settingsFor(db);
  const contentId = newId('cnt');
  const pkg = { voice: { engine: 'voxcpm2' } };

  await assert.rejects(
    () => synthesiseScenes({
      scenes: [{ id: 's1', narration: 'Test.' }],
      dir: path.join(paths.media, contentId, 'vox-range-guard'),
      settings, db, secrets: null, jobId: null, contentId, pkg,
      isRange: true,
    }),
    (err) => {
      assert.equal(err.code, 'conflict', `expected conflict, got ${err.code}: ${err.message}`);
      assert.match(err.message, /A full render is needed/i);
      return true;
    },
  );
});

// ── 6. creatorReviewChecks: voxcpm2 render → cloned-narration check ───────────────────────

test('creatorReviewChecks: voxcpm2 render → includes cloned-narration check (creator.voice)', () => {
  const pkg = { voice: { engine: 'voxcpm2' } };
  const render = { tts_provider: 'voxcpm2' };
  const checks = creatorReviewChecks(pkg, render);

  assert.ok(checks.length > 0, `must return checks for a voxcpm2 render; got empty array`);
  assert.ok(checks.some((c) => c.id === 'creator.voice'),
    `creator.voice check required for cloned voice; got: ${checks.map((c) => c.id).join(', ')}`);
  assert.ok(checks.every((c) => c.status === 'manual'), 'all creator checks must be manual');
});

test('creatorReviewChecks: voxcpm2 via pkg.voice.engine + tts_provider → cloned check fires', () => {
  // Covers both paths in narrationChecks: pkg.voice.engine check and tts_provider check.
  const pkgEngineOnly = { fullAi: true, voice: { engine: 'voxcpm2' } };
  const render = { tts_provider: 'voxcpm2' };
  const checks = creatorReviewChecks(pkgEngineOnly, render);
  assert.ok(checks.some((c) => c.id === 'creator.voice'),
    'cloned-voice check must fire when voice.engine is voxcpm2');
});

// ── 12-13. review of the fix (5 Dec 2026): the two later errors still named IndicF5 for a voxcpm2 video ──

test('synthesiseIndicF5: engine voxcpm2, narration file gone from disk → error names VoxCPM2 and "AI voice video"; indicf5 text unchanged',
  { skip: noFfmpeg }, async () => {
    const db = freshDb('vox-file-gone');
    const scenes = [{ id: 's1', narration: 'Test.' }];
    for (const [engine, name, run] of [['voxcpm2', /VoxCPM2/, /AI voice video/], ['indicf5', /IndicF5/, /Poori AI video/]]) {
      const contentId = newId('cnt');
      const dir = path.join(paths.media, contentId, 'vox-file-gone');
      const { destPath } = await insertNarrationAsset(db, { contentId, versionId: newId('vsn'), scenes: [{ id: 's1', start: 0, end: 2 }] });
      fs.rmSync(destPath);
      await assert.rejects(
        () => synthesiseIndicF5({ scenes, dir, db, contentId, engine }),
        (err) => {
          assert.equal(err.name, 'IntegrationError', `${engine}: got ${err.name}: ${err.message}`);
          assert.match(err.message, name, `${engine}: "${err.message}"`);
          assert.match(err.hint, run, `${engine}: "${err.hint}"`);
          if (engine === 'voxcpm2') assert.doesNotMatch(`${err.message} ${err.hint}`, /IndicF5|Poori/i);
          return true;
        },
      );
    }
  });

test('synthesiseIndicF5: engine voxcpm2, a scene missing from the stored narration → error names VoxCPM2 and "AI voice video"; indicf5 text unchanged',
  { skip: noFfmpeg }, async () => {
    const db = freshDb('vox-scene-gone');
    const scenes = [{ id: 's1', narration: 'One.' }, { id: 's9', narration: 'Nine.' }];
    for (const [engine, wanted] of [['voxcpm2', /VoxCPM2 narration.*"AI voice video"/], ['indicf5', /IndicF5 narration.*"Poori AI video"/]]) {
      const contentId = newId('cnt');
      const dir = path.join(paths.media, contentId, 'vox-scene-gone');
      await insertNarrationAsset(db, { contentId, versionId: newId('vsn'), scenes: [{ id: 's1', start: 0, end: 2 }] });
      await assert.rejects(
        () => synthesiseIndicF5({ scenes, dir, db, contentId, engine }),
        (err) => {
          assert.equal(err.name, 'IntegrationError', `${engine}: got ${err.name}: ${err.message}`);
          assert.match(err.message, /s9/);
          assert.match(err.message, wanted, `${engine}: "${err.message}"`);
          if (engine === 'voxcpm2') assert.doesNotMatch(err.message, /IndicF5|Poori/i);
          return true;
        },
      );
    }
  });

// ── 6 Dec security review: a stored narration that names another computer is refused before anything opens it ──
test('synthesiseIndicF5: a narration with a network path is refused before any disk call; the folder is never shown',
  async () => {
    const db = freshDb('vox-network');
    const scenes = [{ id: 's1', narration: 'Test.' }];
    const contentId = newId('cnt');
    const dir = path.join(paths.media, contentId, 'vox-network');
    const { assetId } = await insertNarrationAsset(db, { contentId, versionId: newId('vsn'), scenes: [{ id: 's1', start: 0, end: 2 }] });
    db.run('UPDATE assets SET path = ? WHERE id = ?', '\\\\attacker-host\\share\\vo.wav', assetId);
    const seen = [];
    const exists = fs.existsSync;
    fs.existsSync = (p) => { seen.push(String(p)); return exists(p); };
    try {
      await assert.rejects(
        () => synthesiseIndicF5({ scenes, dir, db, contentId, engine: 'voxcpm2' }),
        (err) => {
          assert.equal(err.name, 'IntegrationError', `got ${err.name}: ${err.message}`);
          assert.match(err.message, /another computer/);
          assert.equal(err.message.includes('attacker-host'), false, 'only the file name');
          return true;
        },
      );
    } finally {
      fs.existsSync = exists;
    }
    assert.deepEqual(seen.filter((p) => p.includes('attacker-host')), []);
  });

// A cloud render inserts the packed narration with its job-folder path (src/cloud/runner.mjs), outside data/media and
// data/uploads: that local path must keep working (the 6 Dec review caught an owned-folder rule that broke it).
test('synthesiseIndicF5: a narration in a cloud job folder (outside the media folders) is still sliced',
  { skip: noFfmpeg }, async () => {
    const db = freshDb('vox-cloud-layout');
    const scenes = [{ id: 's1', narration: 'Test.' }];
    const contentId = newId('cnt');
    const dir = path.join(paths.media, contentId, 'vox-cloud-layout');
    const { assetId, destPath } = await insertNarrationAsset(db, { contentId, versionId: newId('vsn'), scenes: [{ id: 's1', start: 0, end: 2 }] });
    const jobFile = path.join(paths.tmp, `job-${assetId}`, 'files', `${assetId}.wav`);
    fs.mkdirSync(path.dirname(jobFile), { recursive: true });
    fs.renameSync(destPath, jobFile);
    db.run('UPDATE assets SET path = ? WHERE id = ?', jobFile, assetId);
    const out = await synthesiseIndicF5({ scenes, dir, db, contentId, engine: 'voxcpm2' });
    assert.equal(out.files.length, 1);
    assert.equal(out.provider, 'voxcpm2');
  });
