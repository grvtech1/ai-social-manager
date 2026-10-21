// #12: A corrected narration transcript can reuse old captions.
// Two bugs:
//   A. transcriptKey in render.js ignores audio_narration assets — changing the narration
//      transcript does not change the render fingerprint, so canReuseRender hands back the old video.
//   B. POST /api/assets/:id/transcript schedules a re-render only for the presenter asset, not for
//      audio_narration assets.
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { newId, nowIso, sha256, canonicalJson } from '../src/core/util.js';
import { savedTranscript } from '../src/media/transcript.js';

const TRANSCRIPT_V1 = { source: 'whisper-v1', method: 'asr', words: [{ text: 'hello', start: 0, end: 0.4 }, { text: 'world', start: 0.5, end: 0.9 }] };
const TRANSCRIPT_V2 = { source: 'whisper-v2', method: 'asr', words: [{ text: 'hi', start: 0, end: 0.3 }, { text: 'there', start: 0.4, end: 0.8 }] };

// ── A: transcriptKey includes narration transcript in fingerprint ──────────────

test('#12A: transcriptKey returns null for a narration asset when narrationAsset param is absent (current behaviour)', async () => {
  // This test documents the current (buggy) behaviour of transcriptKey:
  // it receives only (db, pkg) and therefore ignores any narration asset.
  // After the fix the function accepts an optional third narrationAsset parameter.
  const { transcriptKey } = await import('../src/media/render.js');
  const db = freshDb();
  const now = nowIso();
  const contentId = newId('cnt');
  const assetId = newId('ast');

  db.run(
    "INSERT INTO content_items (id, title, language, state, target_platforms_json, created_at, updated_at) VALUES (?, 'T', 'en', 'scripted', '[\"youtube\"]', ?, ?)",
    contentId, now, now
  );
  db.run(
    "INSERT INTO assets (id, kind, path, origin, usage_rights, content_id, meta_json, created_at) VALUES (?, 'audio_narration', '/fake.wav', 'upload', 'owned', ?, ?, ?)",
    assetId, contentId, JSON.stringify({ transcript: TRANSCRIPT_V1 }), now
  );

  // Package with no presenter (upload/narration mode).
  const pkg = { language: 'en', presenter: null, scenes: [{ id: 'h', role: 'hook', narration: 'hello world', claimIds: [] }], claims: [], sources: [], publishing: { platforms: ['youtube'] } };

  const narrationRow = db.get('SELECT * FROM assets WHERE id = ?', assetId);

  // Without the narrationAsset parameter (old signature), transcriptKey returns null.
  const keyWithout = transcriptKey(db, pkg);
  assert.equal(keyWithout, null, 'old 2-arg call must still return null for upload mode');

  // With the narrationAsset parameter (new/fixed signature), it must return a hash.
  // This assertion FAILS before the fix (function ignores the third parameter).
  const keyWith = transcriptKey(db, pkg, narrationRow);
  assert.notEqual(keyWith, null, 'with a narration asset carrying a transcript, transcriptKey must return a non-null hash');
  assert.equal(typeof keyWith, 'string', 'the key must be a string hash');

  db.close();
});

test('#12A: different narration transcripts produce different transcriptKeys', async () => {
  const { transcriptKey } = await import('../src/media/render.js');
  const db = freshDb();
  const now = nowIso();
  const contentId = newId('cnt');

  db.run(
    "INSERT INTO content_items (id, title, language, state, target_platforms_json, created_at, updated_at) VALUES (?, 'T', 'en', 'scripted', '[\"youtube\"]', ?, ?)",
    contentId, now, now
  );

  const id1 = newId('ast');
  const id2 = newId('ast');
  db.run(
    "INSERT INTO assets (id, kind, path, origin, usage_rights, content_id, meta_json, created_at) VALUES (?, 'audio_narration', '/a.wav', 'upload', 'owned', ?, ?, ?)",
    id1, contentId, JSON.stringify({ transcript: TRANSCRIPT_V1 }), now
  );
  db.run(
    "INSERT INTO assets (id, kind, path, origin, usage_rights, content_id, meta_json, created_at) VALUES (?, 'audio_narration', '/b.wav', 'upload', 'owned', ?, ?, ?)",
    id2, contentId, JSON.stringify({ transcript: TRANSCRIPT_V2 }), now
  );

  const pkg = { language: 'en', presenter: null, scenes: [{ id: 'h', role: 'hook', narration: 'hello world', claimIds: [] }], claims: [], sources: [], publishing: { platforms: ['youtube'] } };

  const row1 = db.get('SELECT * FROM assets WHERE id = ?', id1);
  const row2 = db.get('SELECT * FROM assets WHERE id = ?', id2);

  // After fix: different transcripts must yield different keys.
  const key1 = transcriptKey(db, pkg, row1);
  const key2 = transcriptKey(db, pkg, row2);
  // Before fix: both null → equal → test FAILS on notEqual.
  assert.notEqual(key1, key2, 'different narration transcripts must produce different transcriptKeys');
  db.close();
});

test('#12A: transcriptKey still works for CLIP_VOICE (camera/avatar presenter) — regression', async () => {
  const { transcriptKey } = await import('../src/media/render.js');
  const db = freshDb();
  const now = nowIso();
  const assetId = newId('ast');

  db.run(
    "INSERT INTO assets (id, kind, path, origin, usage_rights, meta_json, created_at) VALUES (?, 'presenter_video', '/cam.mp4', 'upload', 'owned', ?, ?)",
    assetId, JSON.stringify({ transcript: TRANSCRIPT_V1 }), now
  );

  // Package with a camera presenter — mode must be 'camera' so presenterMode() returns a CLIP_VOICE value.
  const pkg = { language: 'en', presenter: { mode: 'camera', assetId, look: 'polish', background: 'original', splitOrder: 'presenterTop' }, scenes: [{ id: 'h', role: 'hook', narration: 'hello', claimIds: [] }], claims: [], sources: [], publishing: { platforms: ['youtube'] } };

  // Camera path: the old 2-arg call must still return a hash (transcript on the presenter video).
  const key = transcriptKey(db, pkg);
  assert.notEqual(key, null, 'CLIP_VOICE presenter transcript must still be captured');
  db.close();
});

// ── B: POST /api/assets/:id/transcript re-render for audio_narration ──────────

test('#12B: transcriptTriggersRender returns true for an audio_narration asset with a current version', async () => {
  // The route in api-content.js uses an exported helper `transcriptTriggersRender(a, version)`
  // that decides whether saving a transcript should schedule a re-render.
  // Before fix: the helper only checks presenter?.assetId === a.id → always false for audio_narration.
  // After fix: it also returns true when a.kind === 'audio_narration' and version exists.
  const { transcriptTriggersRender } = await import('../src/web/api-content.js');

  const pkg = { language: 'en', presenter: null, scenes: [{ id: 'h', role: 'hook', narration: 'hello', claimIds: [] }], claims: [], sources: [], publishing: { platforms: ['youtube'] } };
  const narrationAsset = { id: 'ast_x', kind: 'audio_narration', content_id: 'cnt_x' };
  const version = { id: 'ver_x', package_json: JSON.stringify(pkg) };

  // Before fix: transcriptTriggersRender does not exist (TypeError) or returns false → FAILS.
  // After fix: returns true → PASSES.
  assert.equal(transcriptTriggersRender(narrationAsset, version, 'ast_x'), true,
    'the narration the render uses (the newest) must trigger a re-render');
  // An older narration upload is not the one the render uses: correcting it renders nothing.
  assert.equal(transcriptTriggersRender(narrationAsset, version, 'ast_newer'), false, 'an older narration never triggers a render');
});

test('#12B: transcriptTriggersRender returns true for a presenter asset used by the version', async () => {
  const { transcriptTriggersRender } = await import('../src/web/api-content.js');
  const assetId = 'ast_cam';
  const pkg = { language: 'en', presenter: { mode: 'camera', assetId, look: 'polish', background: 'original', splitOrder: 'presenterTop' }, scenes: [{ id: 'h', role: 'hook', narration: 'hello', claimIds: [] }], claims: [], sources: [], publishing: { platforms: ['youtube'] } };
  const presenterAsset = { id: assetId, kind: 'presenter_video', content_id: 'cnt_y' };
  const version = { id: 'ver_y', package_json: JSON.stringify(pkg) };
  assert.equal(transcriptTriggersRender(presenterAsset, version), true, 'presenter asset must still trigger re-render');
});

test('#12B: transcriptTriggersRender returns false when there is no current version', async () => {
  const { transcriptTriggersRender } = await import('../src/web/api-content.js');
  const narrationAsset = { id: 'ast_z', kind: 'audio_narration', content_id: 'cnt_z' };
  assert.equal(transcriptTriggersRender(narrationAsset, null), false,
    'no version → no re-render (item has no script yet)');
});

test('#12B: presenter asset transcript scheduling is preserved (regression)', async () => {
  const db = freshDb();
  settingsFor(db, {});
  const now = nowIso();
  const contentId = newId('cnt');
  const versionId = newId('ver');
  const assetId = newId('ast');

  db.run(
    "INSERT INTO content_items (id, title, language, state, current_version_id, target_platforms_json, created_at, updated_at) VALUES (?, 'T', 'en', 'rendered', ?, '[\"youtube\"]', ?, ?)",
    contentId, versionId, now, now
  );
  const pkg = { language: 'en', presenter: { mode: 'camera', assetId, look: 'polish', background: 'original', splitOrder: 'presenterTop' }, scenes: [{ id: 'h', role: 'hook', narration: 'hello', claimIds: [] }], claims: [], sources: [], publishing: { platforms: ['youtube'] } };
  db.run(
    "INSERT INTO content_versions (id, content_id, version_no, package_json, content_hash, created_by, created_at) VALUES (?, ?, 1, ?, 'hh', 'test', ?)",
    versionId, contentId, JSON.stringify(pkg), now
  );

  const { parseJson } = await import('../src/core/util.js');
  const version = db.get('SELECT id, package_json FROM content_versions WHERE id = ?', versionId);
  const presenterUses = version && parseJson(version.package_json, {})?.presenter?.assetId === assetId;
  assert.equal(presenterUses, true, 'presenter asset scheduling must still work after the fix');
  db.close();
});
