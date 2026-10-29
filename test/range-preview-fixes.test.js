// M2 Slice 1 review fixes — TDD. All tests written before implementation.
// Covers:
//   F1. PREVIEW_STATUSES: range_preview* rows must never appear as the video's real render
//   F2. prune: markInterruptedRenders handles range_previewing → range_preview_failed
//   F2. prune: pruneRenders candidates include old range_preview dirs
//   F3. rangeSettings: never calls cloud ASR (deepgram → estimated_from_word_count)
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import { freshDb, settingsFor } from './helpers.js';
import { newId, nowIso } from '../src/core/util.js';
import {
  createContentItem,
  addVersion,
  contentDetail,
  currentVersion,
  PREVIEW_STATUSES,       // ← RED: not yet exported
} from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { markInterruptedRenders, pruneRenders } from '../src/ops/prune.js';
import { paths, ensureDataDirs } from '../src/config.js';
import {
  rangeSettings,          // ← RED: not yet exported
} from '../src/content/editor-range-preview.js';

// ── helpers ──────────────────────────────────────────────────────────────────

function makeItem(db) {
  const settings = settingsFor(db, { production: { voice: { provider: 'sapi' } } });
  const idea = getIdea('token-basics');
  const item = createContentItem(db, { title: idea.title, series: idea.series, pillar: idea.pillar });
  addVersion(db, item.id, packageFromIdea(idea, settings), { createdBy: 'test' });
  return { item, version: currentVersion(db, item.id) };
}

function insertRender(db, contentId, versionId, status) {
  const id = newId('rnd');
  db.run(
    'INSERT INTO renders (id, content_id, version_id, status, created_at) VALUES (?, ?, ?, ?, ?)',
    id, contentId, versionId, status, nowIso(),
  );
  return id;
}

// ── F1. PREVIEW_STATUSES export ───────────────────────────────────────────────

test('F1: PREVIEW_STATUSES is exported from store.js and contains all six preview/range statuses', () => {
  // Fails RED until PREVIEW_STATUSES is exported
  assert.ok(Array.isArray(PREVIEW_STATUSES), 'PREVIEW_STATUSES must be an exported array');
  const required = [
    'preview', 'previewing', 'preview_failed',
    'range_preview', 'range_previewing', 'range_preview_failed',
  ];
  for (const s of required) {
    assert.ok(PREVIEW_STATUSES.includes(s), `PREVIEW_STATUSES must include '${s}'`);
  }
  // succeeded and failed must NOT be in the set (they are valid real-render statuses)
  assert.ok(!PREVIEW_STATUSES.includes('succeeded'), "'succeeded' must not be in PREVIEW_STATUSES");
  assert.ok(!PREVIEW_STATUSES.includes('failed'), "'failed' must not be in PREVIEW_STATUSES");
});

test('F1: contentDetail returns render:null when the only render has status range_preview', () => {
  // Fails RED: NOT IN clause in store.js:128 doesn't block range_preview
  const db = freshDb('f1-rp');
  const { item, version } = makeItem(db);
  insertRender(db, item.id, version.id, 'range_preview');
  const detail = contentDetail(db, item.id);
  assert.equal(detail.render, null, "range_preview must not be returned as the real render");
});

test('F1: contentDetail returns render:null when the only render has status range_previewing', () => {
  // Fails RED: range_previewing not blocked
  const db = freshDb('f1-rpg');
  const { item, version } = makeItem(db);
  insertRender(db, item.id, version.id, 'range_previewing');
  const detail = contentDetail(db, item.id);
  assert.equal(detail.render, null, "range_previewing must not be returned as the real render");
});

test('F1: contentDetail returns render:null when the only render has status range_preview_failed', () => {
  // Fails RED: range_preview_failed not blocked
  const db = freshDb('f1-rpf');
  const { item, version } = makeItem(db);
  insertRender(db, item.id, version.id, 'range_preview_failed');
  const detail = contentDetail(db, item.id);
  assert.equal(detail.render, null, "range_preview_failed must not be returned as the real render");
});

test('F1: contentDetail still returns a succeeded render when one exists', () => {
  // Sanity check: the fix must not break the happy path
  const db = freshDb('f1-ok');
  const { item, version } = makeItem(db);
  // one range preview AND one succeeded — succeeded must win
  insertRender(db, item.id, version.id, 'range_preview');
  const succId = insertRender(db, item.id, version.id, 'succeeded');
  const detail = contentDetail(db, item.id);
  assert.ok(detail.render !== null, 'succeeded render must be returned');
  assert.equal(detail.render.id, succId);
});

// ── F2. markInterruptedRenders: range_previewing → range_preview_failed ───────

test('F2: markInterruptedRenders marks range_previewing rows as range_preview_failed', () => {
  // Fails RED: current IN clause is ('running','previewing') — misses range_previewing
  const db = freshDb('f2-irp');
  const { item, version } = makeItem(db);

  // one regular stale previewing + one range_previewing
  const prevId = insertRender(db, item.id, version.id, 'previewing');
  const rangeId = insertRender(db, item.id, version.id, 'range_previewing');

  const found = markInterruptedRenders(db);
  assert.ok(found >= 2, 'both stale renders must be found');

  assert.equal(
    db.get('SELECT status FROM renders WHERE id = ?', prevId).status,
    'preview_failed',
    'previewing → preview_failed (existing behaviour must still work)',
  );
  assert.equal(
    db.get('SELECT status FROM renders WHERE id = ?', rangeId).status,
    'range_preview_failed',
    'range_previewing must become range_preview_failed',
  );
});

// ── F2. pruneRenders: range_preview is a prune candidate ─────────────────────

test('F2: pruneRenders prunes old range_preview dirs', () => {
  ensureDataDirs();
  const db = freshDb('f2-prune-rp');
  const { item, version } = makeItem(db);

  const renderId = newId('rnd');
  const dir = path.join(paths.media, item.id, renderId);
  fs.mkdirSync(dir, { recursive: true });
  const old = new Date(Date.now() - 10 * 86_400_000).toISOString();
  db.run(
    "INSERT INTO renders (id, content_id, version_id, status, dir, created_at) VALUES (?, ?, ?, 'range_preview', ?, ?)",
    renderId, item.id, version.id, dir, old,
  );

  // Fails RED: candidates IN clause doesn't include 'range_preview'
  const result = pruneRenders(db, { olderThanDays: 7 });
  assert.ok(result.removedRenders >= 1, 'old range_preview render must be removed');
  assert.ok(!fs.existsSync(dir), 'range_preview dir must be deleted on disk');
});

test('F2: pruneRenders prunes old range_preview_failed dirs', () => {
  ensureDataDirs();
  const db = freshDb('f2-prune-rpf');
  const { item, version } = makeItem(db);

  const renderId = newId('rnd');
  const dir = path.join(paths.media, item.id, renderId);
  fs.mkdirSync(dir, { recursive: true });
  const old = new Date(Date.now() - 10 * 86_400_000).toISOString();
  db.run(
    "INSERT INTO renders (id, content_id, version_id, status, dir, created_at) VALUES (?, ?, ?, 'range_preview_failed', ?, ?)",
    renderId, item.id, version.id, dir, old,
  );

  const result = pruneRenders(db, { olderThanDays: 7 });
  assert.ok(result.removedRenders >= 1, 'old range_preview_failed render must be removed');
  assert.ok(!fs.existsSync(dir), 'range_preview_failed dir must be deleted on disk');
});

// ── F1b. approved state does not block range preview ─────────────────────────

test('F1b: PREVIEW_STATUSES does not include succeeded or failed (sanity)', () => {
  // Importing PREVIEW_STATUSES to confirm the export is stable
  assert.ok(!PREVIEW_STATUSES.includes('succeeded'), "'succeeded' must not be in PREVIEW_STATUSES");
  assert.ok(!PREVIEW_STATUSES.includes('failed'), "'failed' must not be in PREVIEW_STATUSES");
  assert.ok(!PREVIEW_STATUSES.includes('pruned'), "'pruned' must not be in PREVIEW_STATUSES");
});

// ── F3. rangeSettings: never calls cloud ASR ──────────────────────────────────

test('F3: rangeSettings is exported from editor-range-preview.js', () => {
  // Fails RED: rangeSettings is not currently exported
  assert.equal(typeof rangeSettings, 'function', 'rangeSettings must be exported');
});

test('F3: rangeSettings switches deepgram to estimated_from_word_count (no cloud ASR for previews)', () => {
  // Fails RED: current impl switches deepgram→whisper, not estimated_from_word_count
  const base = { production: { timing: { method: 'deepgram' }, voice: { provider: 'sapi' } } };
  const out = rangeSettings(base);
  assert.equal(
    out.production.timing.method,
    'estimated_from_word_count',
    'deepgram must be replaced with estimated_from_word_count — never charge cloud ASR for a range preview',
  );
  // Must be immutable — original unchanged
  assert.equal(base.production.timing.method, 'deepgram', 'rangeSettings must not mutate the original settings');
});

test('F3: rangeSettings leaves non-deepgram timing methods unchanged', () => {
  for (const method of ['whisper', 'estimated_from_word_count', 'whisper_aligned']) {
    const s = { production: { timing: { method }, voice: { provider: 'sapi' } } };
    const out = rangeSettings(s);
    assert.equal(out.production.timing.method, method, `timing.method=${method} must be left unchanged`);
  }
});

test('F3: rangeSettings works when no timing key exists in settings', () => {
  const s = { production: { voice: { provider: 'sapi' } } };
  assert.doesNotThrow(() => rangeSettings(s), 'must not throw when production.timing is absent');
});
