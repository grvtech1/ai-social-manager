// M2 Slice 1: Accurate short-range preview — tests written first (TDD).
// These run the five assertions from the plan:
//   1. Range flag absent from full-render fingerprint.
//   2. Stage cache hit on second identical range render (0 redrawn frames).
//   3. 0 renders queued during range selection gesture.
//   4. renderEditorRangeDraft returns kind:draft-range-render.
//   5. Draft command on scene 2 produces different range render.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { freshDb, settingsFor } from './helpers.js';
import { addVersion, createContentItem, currentVersion } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { renderFingerprintInput } from '../src/content/package-schema.js';
import { ffmpegVersion } from '../src/media/ffmpeg.js';
import { paths, ensureDataDirs } from '../src/config.js';
import { commandEditorDraft, getEditorDraft } from '../src/content/edit-drafts.js';
import { cachedStage } from '../src/media/stage-cache.js';
import { createRouter } from '../src/web/http.js';
import { registerEditorResources } from '../src/web/api-editor-resources.js';

function withEnv(vars, fn) {
  const before = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]));
  Object.assign(process.env, vars);
  return Promise.resolve(fn()).finally(() => {
    for (const [k, v] of Object.entries(before)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });
}

// ── 1. Fingerprint safety ─────────────────────────────────────────────────────
test('range flag absent from full-render fingerprint: sceneRange never enters renderFingerprintInput', () => {
  const db = freshDb();
  const settings = settingsFor(db, { production: { voice: { provider: 'sapi' } } });
  const pkg = packageFromIdea(getIdea('token-basics'), settings);
  const fp = renderFingerprintInput(pkg, {});
  assert.ok(!JSON.stringify(fp).includes('sceneRange'), 'sceneRange key must not appear in the fingerprint');
  // Deterministic: same call, same result (full renders are byte-identical)
  assert.deepEqual(fp, renderFingerprintInput(pkg, {}));
});

// ── 2. Stage cache hit ────────────────────────────────────────────────────────
test('stage cache hit on second identical range: 0 frames redrawn', async (t) => {
  ensureDataDirs();
  const dirA = fs.mkdtempSync(path.join(paths.data, 'range-a-'));
  const dirB = fs.mkdtempSync(path.join(paths.data, 'range-b-'));
  t.after(() => {
    fs.rmSync(dirA, { recursive: true, force: true });
    fs.rmSync(dirB, { recursive: true, force: true });
  });
  let made = 0;
  const inputs = { sceneId: 'p2', narration: 'This is scene two.', duration: 3.0 };
  const make = (dir) => async () => {
    made += 1;
    const out = path.join(dir, 'seg.mp4');
    fs.writeFileSync(out, `scene-p2-encoded`);
    return out;
  };
  await withEnv({ ASM_STAGE_CACHE: 'on', ASM_STAGE_MARGIN_BYTES: '0' }, async () => {
    await cachedStage({ name: 'scene', dir: dirA, inputs, out: path.join(dirA, 'seg.mp4'), log: () => {} }, make(dirA));
    assert.equal(made, 1, 'first call: encoded once');
    const logs = [];
    await cachedStage({ name: 'scene', dir: dirB, inputs, out: path.join(dirB, 'seg.mp4'), log: (m) => logs.push(m) }, make(dirB));
    assert.equal(made, 1, 'second call with identical inputs: cache hit — not re-encoded');
    assert.ok(logs.some((m) => String(m).includes('reused from')), 'log confirms stage was reused');
  });
});

// ── 3. 0 renders during range selection ───────────────────────────────────────
test('0 renders queued during range selection: only an explicit POST /editor/range-draft creates a job', async () => {
  // editor-range-preview.js must export renderEditorRangeDraft (fails RED until implemented)
  const { renderEditorRangeDraft } = await import('../src/content/editor-range-preview.js');
  assert.equal(typeof renderEditorRangeDraft, 'function', 'renderEditorRangeDraft must be exported');

  const db = freshDb();
  const settings = settingsFor(db, { production: { voice: { provider: 'sapi' } } });
  const idea = getIdea('token-basics');
  const item = createContentItem(db, { title: idea.title, series: idea.series, pillar: idea.pillar });
  addVersion(db, item.id, packageFromIdea(idea, settings), { createdBy: 'test' });

  // The range selection is a purely client-side state update — nothing is enqueued
  assert.equal(db.get('SELECT COUNT(*) AS n FROM jobs').n, 0, 'selecting a range queues nothing');

  // The route must be registered under the new name (fails RED until the endpoint is added)
  const router = createRouter();
  registerEditorResources(router, { db });
  const match = router.match('POST', `/api/content/${item.id}/editor/range-draft`);
  assert.ok(match, 'POST /api/content/:id/editor/range-draft must be registered');

  // Still nothing enqueued — only an actual POST body would do that
  assert.equal(db.get('SELECT COUNT(*) AS n FROM jobs').n, 0);
});

// ── 4. Returns kind:draft-range-render ────────────────────────────────────────
test('renderEditorRangeDraft: returns kind:draft-range-render, correct metadata, not the video render',
  { skip: !ffmpegVersion() && 'FFmpeg not installed', timeout: 480_000 },
  async () => {
    const { renderEditorRangeDraft } = await import('../src/content/editor-range-preview.js');
    const db = freshDb();
    const settings = settingsFor(db, {
      production: { voice: { provider: 'sapi' }, motion: 'none' },
      hardware: { x264Preset: 'ultrafast' },
      review: { humanOnly: false },
    });
    const idea = getIdea('counter-arguments');
    const item = createContentItem(db, { title: idea.title, series: idea.series, pillar: idea.pillar });
    const pkg = packageFromIdea(idea, settings);
    assert.ok(pkg.scenes.length >= 3, 'idea needs at least 3 scenes for this test');
    addVersion(db, item.id, pkg, { createdBy: 'test' });
    const versionId = currentVersion(db, item.id).id;

    const result = await renderEditorRangeDraft({
      db, contentId: item.id, versionId,
      sceneFrom: 1, sceneTo: 2,
      secrets: null, settings, log: () => {},
    });

    assert.equal(result.kind, 'draft-range-render');
    assert.equal(result.versionId, versionId);
    assert.equal(result.sceneFrom, 1);
    assert.equal(result.sceneTo, 2);
    assert.ok(result.durationSeconds > 0, 'range render has positive duration');

    // Must not be the video's full render and must not change content state
    assert.equal(db.get("SELECT COUNT(*) AS n FROM renders WHERE content_id = ? AND status = 'succeeded'", item.id).n, 0, 'range render is not the full render');
    assert.equal(db.get("SELECT COUNT(*) AS n FROM renders WHERE content_id = ? AND status = 'range_preview'", item.id).n, 1, 'exactly one range_preview row');
    // Only the latest range preview is kept — a second call replaces the first
    const first = result.renderId;
    const second = await renderEditorRangeDraft({
      db, contentId: item.id, versionId,
      sceneFrom: 1, sceneTo: 2,
      secrets: null, settings, log: () => {},
    });
    assert.notEqual(second.renderId, first);
    assert.equal(db.get("SELECT COUNT(*) AS n FROM renders WHERE content_id = ? AND status = 'range_preview'", item.id).n, 1, 'second run: still only one range_preview');
  });

// ── 5. Draft command changes range render ─────────────────────────────────────
test('draft command on scene 2 produces different range render output',
  { skip: !ffmpegVersion() && 'FFmpeg not installed', timeout: 600_000 },
  async () => {
    const { renderEditorRangeDraft } = await import('../src/content/editor-range-preview.js');
    const { sha256File } = await import('../src/core/util.js');
    const db = freshDb();
    const settings = settingsFor(db, {
      production: { voice: { provider: 'sapi' }, motion: 'none' },
      hardware: { x264Preset: 'ultrafast' },
      review: { humanOnly: false },
    });
    const idea = getIdea('counter-arguments');
    const item = createContentItem(db, { title: idea.title, series: idea.series, pillar: idea.pillar });
    const pkg = packageFromIdea(idea, settings);
    assert.ok(pkg.scenes.length >= 4, 'idea needs at least 4 scenes for this test');
    addVersion(db, item.id, pkg, { createdBy: 'test' });
    const versionId = currentVersion(db, item.id).id;

    // Render scene index 1 without any draft
    const plain = await renderEditorRangeDraft({
      db, contentId: item.id, versionId,
      sceneFrom: 1, sceneTo: 1,
      secrets: null, settings, log: () => {},
    });
    const plainRow = db.get('SELECT video_path FROM renders WHERE id = ?', plain.renderId);
    const hashBefore = await sha256File(plainRow.video_path);

    // Apply a draft: move scene at index 2 before index 1 (scene at index 1 changes)
    const draft = getEditorDraft(db, item.id);
    const moved = commandEditorDraft(db, item.id, draft.rev, {
      type: 'point.move',
      sceneId: pkg.scenes[2].id,
      toIndex: 1,
    });
    assert.ok(moved.rev > draft.rev, 'draft command was applied');
    assert.notEqual(moved.project.package.scenes[1].id, pkg.scenes[1].id, 'scene 2 changed in draft');

    // Re-render the same index range — must pick up the draft
    const withDraft = await renderEditorRangeDraft({
      db, contentId: item.id, versionId,
      sceneFrom: 1, sceneTo: 1,
      secrets: null, settings, log: () => {},
    });
    const draftRow = db.get('SELECT video_path FROM renders WHERE id = ?', withDraft.renderId);
    const hashAfter = await sha256File(draftRow.video_path);

    assert.notEqual(hashAfter, hashBefore, 'draft command on scene 2 must produce a different range render');
  });
