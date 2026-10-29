// LOW fix: prevGood dead code — dropRangePreviews(null) at line 171 deletes range_preview
// rows BEFORE prevGood is queried, so old preview is gone when a new render fails.
//
// L1. dropInProgressRangePreviews (new fn) must leave range_preview rows intact.
// L2. renderEditorRangeDraft failure must preserve the old range_preview DB row.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { newId, nowIso } from '../src/core/util.js';
import { createContentItem, addVersion, currentVersion } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { paths, ensureDataDirs } from '../src/config.js';
import {
  dropInProgressRangePreviews, // ← RED: not yet exported
  renderEditorRangeDraft,
} from '../src/content/editor-range-preview.js';

// ── helpers ──────────────────────────────────────────────────────────────────

function insertRenderRow(db, contentId, versionId, status) {
  const id = newId('rnd');
  db.run(
    'INSERT INTO renders (id, content_id, version_id, status, fingerprint, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    id, contentId, versionId, status, 'fakefp', nowIso(),
  );
  return id;
}

function insertNarrationAsset(db, contentId, filePath) {
  const id = newId('ast');
  db.run(
    `INSERT INTO assets (id, content_id, kind, path, sha256, origin, usage_rights, meta_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id, contentId, 'audio_narration', filePath, 'fakehash', 'auto', 'own', '{}', nowIso(),
  );
  return id;
}

function makeItem(db, voicePatch = {}) {
  const settings = settingsFor(db, {
    production: {
      voice: { provider: 'sapi', ...voicePatch },
      motion: 'none',
      timing: { method: 'deepgram' },
    },
    hardware: { x264Preset: 'ultrafast' },
    review: { humanOnly: false },
  });
  const idea = getIdea('token-basics');
  const item = createContentItem(db, { title: idea.title, series: idea.series, pillar: idea.pillar });
  addVersion(db, item.id, packageFromIdea(idea, settings), { createdBy: 'test' });
  return { item, version: currentVersion(db, item.id), settings };
}

// ── L1. dropInProgressRangePreviews ─────────────────────────────────────────────

test('L1: dropInProgressRangePreviews exported', () => {
  // RED: not yet exported
  assert.equal(typeof dropInProgressRangePreviews, 'function');
});

test('L1: dropInProgressRangePreviews drops range_previewing and range_preview_failed but NOT range_preview', () => {
  // RED: function does not exist yet
  const db = freshDb('l1-drop');
  const { item, version } = makeItem(db);

  const goodId = insertRenderRow(db, item.id, version.id, 'range_preview');
  const inProgressId = insertRenderRow(db, item.id, version.id, 'range_previewing');
  const failedId = insertRenderRow(db, item.id, version.id, 'range_preview_failed');

  dropInProgressRangePreviews(db, item.id);

  assert.ok(db.get('SELECT id FROM renders WHERE id = ?', goodId), 'range_preview row must survive');
  assert.equal(db.get('SELECT id FROM renders WHERE id = ?', inProgressId), null, 'range_previewing must be dropped');
  assert.equal(db.get('SELECT id FROM renders WHERE id = ?', failedId), null, 'range_preview_failed must be dropped');
});

test('L1: old range_preview is still queryable after dropInProgressRangePreviews (prevGood can capture it)', () => {
  const db = freshDb('l1-prevgood-visible');
  const { item, version } = makeItem(db);

  const goodId = insertRenderRow(db, item.id, version.id, 'range_preview');
  insertRenderRow(db, item.id, version.id, 'range_previewing');

  dropInProgressRangePreviews(db, item.id);

  // prevGood query: same as in renderEditorRangeDraft
  const prevGood = db.all("SELECT id FROM renders WHERE content_id = ? AND status = 'range_preview'", item.id);
  assert.equal(prevGood.length, 1, 'prevGood must find the old range_preview after dropInProgress');
  assert.equal(prevGood[0].id, goodId);
});

// ── L2. render failure preserves old range_preview ───────────────────────────────

test('L2: render failure must NOT delete old range_preview — old preview stays for UI while new one re-renders', async () => {
  // RED: dropRangePreviews(null) currently deletes the range_preview row before renderContent,
  //      so prevGood is always empty and old preview is lost on failure.
  ensureDataDirs();
  const db = freshDb('l2-prevgood-fail');
  const { item, version, settings } = makeItem(db, {
    provider: 'elevenlabs',
    elevenlabsVoiceId: 'vid',
    elevenlabsModel: 'eleven_multilingual_v2',
  });

  // Insert old good range_preview row (no dir — just the DB row)
  const oldRenderId = insertRenderRow(db, item.id, version.id, 'range_preview');

  // Insert narration asset pointing to a NON-EXISTENT file.
  // This causes renderContent to fail inside buildAudio (normaliseWav → FFmpeg → file not found).
  // The render row gets created (range_previewing) then updated to range_preview_failed.
  // The old range_preview row must be UNAFFECTED.
  insertNarrationAsset(db, item.id, '/nonexistent-for-test-purposes/narration.wav');

  // renderEditorRangeDraft must throw (render pipeline failure, not a guard error)
  await assert.rejects(
    () => renderEditorRangeDraft({
      db, contentId: item.id, versionId: version.id,
      sceneFrom: 0, sceneTo: 1,
      secrets: null, settings,
    }),
    (err) => {
      assert.doesNotMatch(
        err.message,
        /Pehle ek baar|Awaaz ka text/,
        'must be a render pipeline error, not a guard refusal',
      );
      return true;
    },
  );

  // OLD range_preview row must STILL exist — it was not deleted by the failed attempt
  const surviving = db.get('SELECT id, status FROM renders WHERE id = ?', oldRenderId);
  assert.ok(surviving, 'old range_preview row must survive a render failure (UI needs it to serve old preview)');
  assert.equal(surviving.status, 'range_preview', 'old row status must remain range_preview unchanged');
});
