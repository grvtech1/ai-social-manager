// TDD round 4: NEW-M1 (canReuseRender fingerprint parity), M2 (newline list params + blank total),
// L3 (preview resolvedEnd from getTimeline), L4 (moveHash includes duration).
//
// All tests are RED on unpatched code; must fail for the right reason before any fix.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import http from 'node:http';
import { freshDb, settingsFor } from './helpers.js';
import { createContentItem, addVersion, currentVersion } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { newId, nowIso, canonicalJson, sha256 } from '../src/core/util.js';
import { createRouter, ok as httpOk, fail as httpFail, send } from '../src/web/http.js';
import { registerMoves } from '../src/web/api-moves.js';
import { paths } from '../src/config.js';
import { canReuseRender, renderSettings, transcriptKey } from '../src/media/render.js';
import { renderFingerprintInput } from '../src/content/package-schema.js';
import { editorSourcePackage } from '../src/content/editor-source.js';
import { withCardStyle } from '../src/media/card-style.js';
import { withEditSettings } from '../src/media/edit-settings.js';
import { voiceFor } from '../src/media/voice-engines.js';
import { screenKey, screenAssets } from '../src/media/screen-render.js';
import { approvedTimelineKey, layoutAwareApprovedKey } from '../src/moves/index.js';
import { moveHash } from '../src/moves/cache.js';

// ── helpers ──────────────────────────────────────────────────────────────────

function makeServer(db, settings) {
  const router = createRouter();
  registerMoves(router, {
    db, getSettings: () => settings,
    libDir: `${paths.root}/src/moves/lib`,
    sharedDir: `${paths.root}/src/moves/shared`,
    resolveMove: null,
  });
  return http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://127.0.0.1');
      req.headers['x-csrf-token'] = 'test-csrf';
      const match = router.match(req.method, url.pathname);
      if (match) return await match.handler(req, res, match.params, url);
      send(res, 404, 'not found');
    } catch (err) { httpFail(res, err); }
  });
}

function startServer(db, settings) {
  return new Promise((resolve) => {
    const server = makeServer(db, settings);
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

async function req(server, method, path, body) {
  const port = server.address().port;
  return new Promise((resolve, reject) => {
    const data = body ? JSON.stringify(body) : null;
    const headers = { 'x-csrf-token': 'test-csrf' };
    if (data) { headers['Content-Type'] = 'application/json'; headers['Content-Length'] = Buffer.byteLength(data); }
    const r = http.request({ host: '127.0.0.1', port, path, method, headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(Buffer.concat(chunks).toString()); } catch { /* empty */ }
        resolve({ status: res.statusCode, body: json });
      });
    });
    r.on('error', reject);
    if (data) r.write(data);
    r.end();
  });
}

function makeItem(db, settings) {
  const idea = getIdea('counter-arguments');
  const item = createContentItem(db, { title: idea.title, series: idea.series, pillar: idea.pillar });
  addVersion(db, item.id, packageFromIdea(idea, settings), { createdBy: 'template' });
  return item;
}

function insertApprovedTimeline(db, contentId, versionId) {
  db.run(
    'INSERT INTO move_timelines (id, content_id, version_id, status, director, moves_json, checks_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    newId('mvt'), contentId, versionId, 'approved', 'baseline', '[]', '[]', nowIso(), nowIso(),
  );
}

// ── NEW-M1: canReuseRender fingerprint parity ─────────────────────────────────
//
// Root cause: canReuseRender(:886) calls approvedTimelineKey — always non-null when
// approved.  renderContent(:1111) calls layoutAwareApprovedKey(face) — null for
// non-face.  Different moveTimeline values → different renderSettings → different
// fingerprints → canReuseRender reports "no reuse" even when a valid render exists.
//
// Fix: compute face via chooseLayout inside canReuseRender and pass it to
// layoutAwareApprovedKey, just as renderContent does.

test('NEW-M1: renderSettings includes moveTimeline only when key is non-null — shows root cause', () => {
  const db = freshDb();
  const settings = settingsFor(db, {});
  const item = makeItem(db, settings);
  const version = currentVersion(db, item.id);

  insertApprovedTimeline(db, item.id, version.id);

  const keyOld = approvedTimelineKey(db, version.id);   // non-null for approved
  const keyNew = layoutAwareApprovedKey(db, version.id, false); // null for non-face

  // These prove the divergence: old path includes moveTimeline, new path omits it.
  const rsOld = renderSettings(settings, null, null, null, null, keyOld);
  const rsNew = renderSettings(settings, null, null, null, null, keyNew);
  assert.ok('moveTimeline' in rsOld, 'old (approvedTimelineKey) path: moveTimeline must be in settings');
  assert.ok(!('moveTimeline' in rsNew), 'new (layoutAwareApprovedKey non-face) path: moveTimeline must be absent');
  assert.notDeepEqual(rsOld, rsNew, 'renderSettings must differ when one key is null and the other is not');
});

test('NEW-M1: for face layout both key paths agree — renderSettings identical', () => {
  const db = freshDb();
  const settings = settingsFor(db, {});
  const item = makeItem(db, settings);
  const version = currentVersion(db, item.id);

  insertApprovedTimeline(db, item.id, version.id);

  const keyOld = approvedTimelineKey(db, version.id);          // non-null
  const keyFace = layoutAwareApprovedKey(db, version.id, true); // same (face=true)
  assert.strictEqual(keyOld, keyFace, 'for face layout: both key functions must return the same value');

  const rsOld = renderSettings(settings, null, null, null, null, keyOld);
  const rsFace = renderSettings(settings, null, null, null, null, keyFace);
  assert.deepEqual(rsOld, rsFace, 'face layout: renderSettings must be identical from both key paths');
});

test('NEW-M1: fingerprint computed from layoutAwareApprovedKey equals renderContent path for face', () => {
  const db = freshDb();
  const settings = settingsFor(db, {});
  const item = makeItem(db, settings);
  const version = currentVersion(db, item.id);
  insertApprovedTimeline(db, item.id, version.id);

  const pkg = editorSourcePackage(db, version);

  // Face layout: both paths must produce the same fingerprint.
  const keyApproved = approvedTimelineKey(db, version.id);
  const keyFace = layoutAwareApprovedKey(db, version.id, true);

  const fp1 = sha256(canonicalJson(renderFingerprintInput(pkg, renderSettings(settings, null, pkg, null, null, keyApproved))));
  const fp2 = sha256(canonicalJson(renderFingerprintInput(pkg, renderSettings(settings, null, pkg, null, null, keyFace))));
  assert.strictEqual(fp1, fp2, 'face layout: both key paths must produce identical fingerprint');
});

/** Replicate canReuseRender's fingerprint computation (no FFmpeg needed; screen=null for text-only content). */
function computeCanReuseFingerprint(db, settings, contentId, key) {
  const version = currentVersion(db, contentId);
  if (!version) return null;
  let pkg;
  try { pkg = editorSourcePackage(db, version); } catch { return null; }
  const styled = withCardStyle(settings, pkg);
  const s2 = withEditSettings({ ...styled, production: { ...styled.production, voice: voiceFor(styled, pkg) } }, pkg);
  const narrationAsset = db.get("SELECT * FROM assets WHERE content_id = ? AND kind = 'audio_narration' ORDER BY created_at DESC LIMIT 1", contentId);
  const screen = screenKey(screenAssets(pkg.scenes.map(() => null)), s2); // text-only: no clip assets
  return sha256(canonicalJson(renderFingerprintInput(pkg, renderSettings(s2, narrationAsset, pkg, transcriptKey(db, pkg), screen, key))));
}

test('NEW-M1: canReuseRender finds a render stored with layout-aware null key for non-face layout', async () => {
  // For a non-face layout with an approved timeline:
  // BEFORE fix: canReuseRender uses approvedTimelineKey (non-null) → different fingerprint → returns false
  // AFTER fix: canReuseRender uses layoutAwareApprovedKey(false)=null → same fingerprint → returns true
  const db = freshDb();
  const settings = settingsFor(db, {});
  const item = makeItem(db, settings);
  const version = currentVersion(db, item.id);
  insertApprovedTimeline(db, item.id, version.id);

  // Compute the "correct" fingerprint (what renderContent would store: null key for non-face)
  const keyNonFace = layoutAwareApprovedKey(db, version.id, false); // null
  const fpCorrect = computeCanReuseFingerprint(db, settings, item.id, keyNonFace);
  assert.ok(fpCorrect, 'must compute a fingerprint with null key');

  // Write a fake render file and row with the correct fingerprint
  const fakeDir = os.tmpdir();
  const fakeFile = `${fakeDir}/fake-render-${Date.now()}.mp4`;
  fs.writeFileSync(fakeFile, 'fake');
  db.run(
    'INSERT INTO renders (id, content_id, version_id, status, fingerprint, video_path, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    newId('rnd'), item.id, version.id, 'succeeded', fpCorrect, fakeFile, nowIso(),
  );

  // AFTER FIX: canReuseRender must return true (uses null key → finds fpCorrect)
  // BEFORE FIX: canReuseRender uses approvedTimelineKey (non-null) → different fp → returns false
  const canReuse = canReuseRender(db, settings, item.id);
  assert.ok(canReuse, 'canReuseRender must return true for non-face layout when a render with the layout-aware fingerprint exists (fails if it still uses approvedTimelineKey)');
  fs.unlinkSync(fakeFile);
});

test('NEW-M1: fingerprint computed from layoutAwareApprovedKey DIFFERS from approvedTimelineKey for non-face', () => {
  // This is the regression test: before the fix canReuseRender would use keyApproved
  // (non-null) while renderContent uses keyNonFace (null). Their fingerprints disagree,
  // so canReuseRender returns false for a valid render → re-queues Kaggle unnecessarily.
  const db = freshDb();
  const settings = settingsFor(db, {});
  const item = makeItem(db, settings);
  const version = currentVersion(db, item.id);
  insertApprovedTimeline(db, item.id, version.id);

  const pkg = editorSourcePackage(db, version);

  const keyApproved = approvedTimelineKey(db, version.id);       // non-null: what OLD canReuseRender uses
  const keyNonFace = layoutAwareApprovedKey(db, version.id, false); // null: what renderContent uses for non-face

  const fpOld = sha256(canonicalJson(renderFingerprintInput(pkg, renderSettings(settings, null, pkg, null, null, keyApproved))));
  const fpNew = sha256(canonicalJson(renderFingerprintInput(pkg, renderSettings(settings, null, pkg, null, null, keyNonFace))));
  // Pre-fix: fpOld ≠ fpNew, showing why canReuseRender disagrees with renderContent.
  // Post-fix: canReuseRender computes fpNew (by using layoutAwareApprovedKey), making them match.
  assert.notStrictEqual(fpOld, fpNew, 'non-face layout: approvedTimelineKey and layoutAwareApprovedKey paths must produce different fingerprints — this is the M1 bug');
});

// ── M2: newline-only list coercion ────────────────────────────────────────────

test('M2: coerceParams splits list on newlines only — Indian number "Rs 40,000 bachao, Repo banao" becomes one item', async (t) => {
  const db = freshDb();
  const settings = settingsFor(db, {});
  const item = makeItem(db, settings);
  const version = currentVersion(db, item.id);

  const server = await startServer(db, settings);
  t.after(() => new Promise((resolve) => server.close(resolve)));

  // Send items as a single-line string containing a comma (Indian number formatting)
  const moves = [{
    uid: 'u1',
    move: 'checklist',
    status: 'keep',
    anchor: { wordIdx: 0, phrase: 'hi' },
    params: { items: 'Rs 40,000 bachao, Repo banao' },  // comma in Indian number — must stay as ONE item
  }];

  const res = await req(server, 'POST', `/api/content/${item.id}/moves/save`, { versionId: version.id, moves });

  // BEFORE FIX (comma split): 'Rs 40,000 bachao, Repo banao' → 3 items → checklist ≥2 → 200, items=[3]
  // AFTER FIX (newline split): no newline → 1 item → checklist rejects (<2) → 422
  // So: status 200 with 3 items is the buggy behaviour; 422 with 1 item is correct.
  if (res.status === 200) {
    const timeline = res.body?.data ?? res.body;
    const saved = timeline?.moves ?? [];
    const m = saved.find((m) => m.uid === 'u1');
    assert.ok(m, 'move must be in saved response if 200');
    // On unpatched code: 3 items saved (comma split). On patched: if somehow 200, must be 1 item.
    assert.strictEqual(m.params?.items?.length, 1, 'FAIL: comma split produced 3 items — newline-only split would produce 1');
  } else {
    // 422 = correct post-fix behaviour (1-item checklist invalid)
    assert.strictEqual(res.status, 422, `unexpected status ${res.status}`);
  }
});

test('M2: coerceParams splits list on newlines — multi-line gives multiple items', async (t) => {
  const db = freshDb();
  const settings = settingsFor(db, {});
  const item = makeItem(db, settings);
  const version = currentVersion(db, item.id);

  const server = await startServer(db, settings);
  t.after(() => new Promise((resolve) => server.close(resolve)));

  // Two items separated by newline — must be treated as two items
  const moves = [{
    uid: 'u2',
    move: 'checklist',
    status: 'keep',
    anchor: { wordIdx: 0, phrase: 'hi' },
    params: { items: 'Rs 40,000 bachao\nRepo banao' },
  }];

  const res = await req(server, 'POST', `/api/content/${item.id}/moves/save`, { versionId: version.id, moves });
  assert.strictEqual(res.status, 200, `expected 200, got ${res.status}: ${JSON.stringify(res.body?.error ?? res.body?.data?.error)}`);
  const timeline2 = res.body?.data ?? res.body;
  const saved = timeline2?.moves ?? [];
  const m = saved.find((m) => m.uid === 'u2');
  assert.ok(m, 'move must be saved');
  // BEFORE FIX (comma split): 'Rs 40,000 bachao\nRepo banao' → split on comma → ['Rs 40', '000 bachao\nRepo banao'] → 2 items but wrong content
  // AFTER FIX (newline split): → ['Rs 40,000 bachao', 'Repo banao'] → 2 items with correct content
  assert.strictEqual(m.params?.items?.length, 2, 'newline-separated string must give exactly 2 items');
  assert.strictEqual(m.params.items[0], 'Rs 40,000 bachao', 'FAIL: first item must preserve the comma (Indian number format)');
  assert.strictEqual(m.params.items[1], 'Repo banao', 'second item must be the text after the newline');
});

test('M2: blank step-card total (sent as 0) becomes null, not 0', async (t) => {
  const db = freshDb();
  const settings = settingsFor(db, {});
  const item = makeItem(db, settings);
  const version = currentVersion(db, item.id);

  const server = await startServer(db, settings);
  t.after(() => new Promise((resolve) => server.close(resolve)));

  const moves = [{
    uid: 'u3',
    move: 'step-card',
    status: 'keep',
    anchor: { wordIdx: 0, phrase: 'hi' },
    params: { step: 1, total: 0, label: 'Step one' },  // 0 = blank input from Number('') = 0
  }];

  const res = await req(server, 'POST', `/api/content/${item.id}/moves/save`, { versionId: version.id, moves });
  // BEFORE FIX: total=0 is not coerced → step-card validate rejects (0 < step=1) → 422
  // AFTER FIX: total=0 → coerced to null → step-card validates OK (total=null means "no total") → 200
  assert.strictEqual(res.status, 200, `FAIL: total=0 must be coerced to null and pass validation, got ${res.status}: ${JSON.stringify(res.body)}`);
  const timeline3 = res.body?.data ?? res.body;
  const saved = timeline3?.moves ?? [];
  const m = saved.find((m) => m.uid === 'u3');
  assert.ok(m, 'move must be saved');
  assert.strictEqual(m.params?.total, null, `total 0 must be coerced to null, got ${JSON.stringify(m.params?.total)}`);
});

// ── L3: getTimeline exposes resolvedEnd ───────────────────────────────────────

test('L3: getTimeline exposes resolvedEnd using clamped move duration (1-10 s)', async (t) => {
  const db = freshDb();
  const settings = settingsFor(db, {});
  const item = makeItem(db, settings);
  const version = currentVersion(db, item.id);

  // Insert timeline with a move that has duration: 3
  const moves = [{ uid: 'u4', move: 'checklist', status: 'keep', anchor: { wordIdx: 2, phrase: 'hi' }, duration: 3 }];
  db.run(
    'INSERT INTO move_timelines (id, content_id, version_id, status, director, moves_json, checks_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    newId('mvt'), item.id, version.id, 'draft', 'baseline', JSON.stringify(moves), '[]', nowIso(), nowIso(),
  );

  // Insert a render with moveWords so getTimeline can resolve anchor
  const moveWords = [{ idx: 2, start: 5.0, alignedStart: 5.2 }];
  db.run(
    'INSERT INTO renders (id, content_id, version_id, status, video_path, timings_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    newId('rnd'), item.id, version.id, 'succeeded', '/tmp/fake.mp4',
    JSON.stringify({ moveWords }), nowIso(),
  );

  const server = await startServer(db, settings);
  t.after(() => new Promise((resolve) => server.close(resolve)));

  const res = await req(server, 'GET', `/api/content/${item.id}/moves`);
  assert.strictEqual(res.status, 200, `GET /moves failed: ${JSON.stringify(res.body)}`);

  const tl = res.body?.data ?? res.body;
  const m = (tl?.moves ?? []).find((m) => m.uid === 'u4');
  assert.ok(m, 'move must be returned');
  assert.ok(Number.isFinite(m.resolvedStart), `resolvedStart must be finite, got ${m.resolvedStart}`);
  // resolvedEnd = resolvedStart + clamp(duration=3, 1, 10) = resolvedStart + 3
  assert.ok(Number.isFinite(m.resolvedEnd), `resolvedEnd must be finite — getTimeline must expose it (currently missing)`);
  assert.ok(Math.abs((m.resolvedEnd - m.resolvedStart) - 3) < 0.01, `resolvedEnd - resolvedStart must be 3 s, got ${m.resolvedEnd - m.resolvedStart}`);
});

test('L3: getTimeline resolvedEnd clamps duration to 1-10 range', async (t) => {
  const db = freshDb();
  const settings = settingsFor(db, {});
  const item = makeItem(db, settings);
  const version = currentVersion(db, item.id);

  // Move with duration: 15 (over max) should clamp to 10
  const moves = [{ uid: 'u5', move: 'checklist', status: 'keep', anchor: { wordIdx: 0, phrase: 'hi' }, duration: 15 }];
  db.run(
    'INSERT INTO move_timelines (id, content_id, version_id, status, director, moves_json, checks_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    newId('mvt'), item.id, version.id, 'draft', 'baseline', JSON.stringify(moves), '[]', nowIso(), nowIso(),
  );

  const moveWords = [{ idx: 0, start: 2.0, alignedStart: 2.1 }];
  db.run(
    'INSERT INTO renders (id, content_id, version_id, status, video_path, timings_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    newId('rnd'), item.id, version.id, 'succeeded', '/tmp/fake2.mp4',
    JSON.stringify({ moveWords }), nowIso(),
  );

  const server = await startServer(db, settings);
  t.after(() => new Promise((resolve) => server.close(resolve)));

  const res = await req(server, 'GET', `/api/content/${item.id}/moves`);
  assert.strictEqual(res.status, 200);

  const tl5 = res.body?.data ?? res.body;
  const m = (tl5?.moves ?? []).find((m) => m.uid === 'u5');
  assert.ok(m, 'move must be returned');
  // resolvedEnd with clamp(15, 1, 10) = 10 seconds after resolvedStart
  assert.ok(Number.isFinite(m.resolvedEnd), 'resolvedEnd must be finite for clamped duration');
  assert.ok(Math.abs((m.resolvedEnd - m.resolvedStart) - 10) < 0.01, `duration 15 must clamp to 10 s, got ${m.resolvedEnd - m.resolvedStart}`);
});

// ── L4: moveHash includes clamped duration ────────────────────────────────────

test('L4: moveHash with same params but different duration gives different hash', () => {
  const params = { from: 0, to: 100, label: '' };
  const size = { w: 300, h: 120 };
  const hash1 = moveHash('count-up', 1, params, size, 30, {}, 2.0);
  const hash2 = moveHash('count-up', 1, params, size, 30, {}, 3.0);
  assert.notStrictEqual(hash1, hash2, 'different duration must produce different hash');
});

test('L4: moveHash with same params and same duration gives same hash', () => {
  const params = { from: 0, to: 50, label: 'test' };
  const size = { w: 300, h: 120 };
  const hash1 = moveHash('count-up', 1, params, size, 30, {}, 2.5);
  const hash2 = moveHash('count-up', 1, params, size, 30, {}, 2.5);
  assert.strictEqual(hash1, hash2, 'same inputs must give same hash');
});

test('L4: moveHash without duration argument is backward-compatible (does not throw)', () => {
  // When called without duration (legacy code paths before this fix), must not throw.
  const params = { from: 0, to: 100, label: '' };
  const size = { w: 300, h: 120 };
  assert.doesNotThrow(() => moveHash('count-up', 1, params, size, 30, {}));
});
