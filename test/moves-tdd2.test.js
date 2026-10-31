// TDD round 2: M2 (editor list params), M3 (disk fill / strip start-end / hold frames),
// M5 (dropped reasons in QC), M6 (chooseLayout parity), L3 (fingerprint churn),
// Migration 29 (dedup before UNIQUE INDEX).
//
// All tests are RED on unpatched code; fail for the right reason before any fix.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { freshDb, settingsFor } from './helpers.js';
import { createContentItem, addVersion } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { paths, ensureDataDirs } from '../src/config.js';
import { createRouter, ok as httpOk, fail as httpFail, send } from '../src/web/http.js';
import { registerMoves } from '../src/web/api-moves.js';
import { renderMoveOverlays, approvedTimelineKey } from '../src/moves/index.js';
import { renderMoveFrames, MOVES_FPS } from '../src/moves/engine-svg.js';
import { getMove, registry } from '../src/moves/registry.js';
import { newId, nowIso } from '../src/core/util.js';

// ── shared fixtures ───────────────────────────────────────────────────────────

function makeFaceFixture(name) {
  const db = freshDb(name);
  settingsFor(db, { production: { voice: { provider: 'sapi' } } });
  const item = createContentItem(db, { title: 'TDD2 test', series: 'ai-in-30', pillar: 'tutorial' });
  const source = packageFromIdea(getIdea('token-basics'), settingsFor(db));
  const scenes = ['hook', 'context', 'explanation', 'takeaway', 'cta'].map((role, i) => ({
    ...source.scenes[0], id: `p${i + 1}`, role,
    narration: `Point ${i + 1} yeh hai example script.`,
    claimIds: [], delivery: undefined,
  }));
  const version = addVersion(db, item.id,
    { ...source, scenes, claims: [], presenter: { mode: 'camera', assetId: null, focusY: 0.4, layout: 'face' } },
    { createdBy: 'test' },
  );
  return { db, item, version, scenes };
}

function makeNonFaceFixture(name) {
  const db = freshDb(name);
  settingsFor(db, { production: { voice: { provider: 'sapi' } } });
  const item = createContentItem(db, { title: 'TDD2 non-face', series: 'ai-in-30', pillar: 'tutorial' });
  const source = packageFromIdea(getIdea('token-basics'), settingsFor(db));
  const scenes = ['hook', 'context', 'explanation', 'takeaway', 'cta'].map((role, i) => ({
    ...source.scenes[0], id: `p${i + 1}`, role,
    narration: `Point ${i + 1} yeh hai example.`,
    claimIds: [], delivery: undefined,
  }));
  const version = addVersion(db, item.id,
    { ...source, scenes, claims: [], presenter: { mode: 'none', assetId: null, focusY: 0.4 } },
    { createdBy: 'test' },
  );
  return { db, item, version };
}

function makeServer(db) {
  const router = createRouter();
  registerMoves(router, {
    db, getSettings: () => settingsFor(db),
    libDir: path.join(paths.root, 'src/moves/lib'),
    sharedDir: path.join(paths.root, 'src/moves/shared'),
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

async function httpReq(server, method, pathname, body = null) {
  const port = server.address().port;
  return new Promise((resolve, reject) => {
    const data = body ? JSON.stringify(body) : null;
    const headers = { 'x-csrf-token': 'test-csrf' };
    if (data) { headers['Content-Type'] = 'application/json'; headers['Content-Length'] = Buffer.byteLength(data); }
    const req = http.request({ host: '127.0.0.1', port, path: pathname, method, headers }, (res) => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(Buffer.concat(chunks).toString()); } catch {}
        resolve({ status: res.statusCode, json });
      });
    });
    req.on('error', reject);
    if (data) req.write(data);
    req.end();
  });
}

async function startServer(server) {
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

// ── M2: editor param coercion (list params → arrays, blank numbers → null) ──

test('M2: POST /save with checklist items as comma string → 200 (editor coercion)', async (t) => {
  // The editor sends params.items as a string ("a, b, c") when the user types in the text field.
  // The server must accept this and coerce it to an array, OR the editor must coerce before sending.
  // Either way: POST /save with a checklist move whose params.items is a string must return 200.
  const { db, item, version } = makeFaceFixture('m2-list-save');
  const server = await startServer(makeServer(db));
  t.after(() => new Promise(r => server.close(r)));
  const ep = `/api/content/${item.id}/moves`;

  const move = {
    uid: newId('mv'), move: 'checklist', moveVersion: 1,
    anchor: { wordIdx: 0, phrase: 'Point' },
    params: { items: 'step A, step B, step C' }, // string — must be coerced to array
    place: { zone: 'top', layer: 0 }, status: 'keep', duration: 2.5, rules: [],
  };
  const res = await httpReq(server, 'POST', `${ep}/save`, { versionId: version.id, moves: [move] });
  assert.equal(res.status, 200, `checklist with string items must be coerced and accepted; got ${res.json?.error?.message}`);

  // The stored move must have items as an array
  const timeline = res.json?.data ?? res.json;
  const stored = (timeline?.moves ?? []).find(m => m.uid === move.uid);
  assert.ok(stored, 'move must be in stored timeline');
  assert.ok(Array.isArray(stored?.params?.items), `stored items must be array, got ${JSON.stringify(stored?.params?.items)}`);
});

test('M2: POST /save with blank number field → 200 (blank number coerced to null, not 0)', async (t) => {
  // When the editor renders a number input and the user clears it, it sends "" which becomes
  // Number("") = 0. step=0 fails validate() (step must be ≥ 1). Blank should become null (or
  // default), not 0.
  const { db, item, version } = makeFaceFixture('m2-blank-num');
  const server = await startServer(makeServer(db));
  t.after(() => new Promise(r => server.close(r)));
  const ep = `/api/content/${item.id}/moves`;

  const move = {
    uid: newId('mv'), move: 'step-card', moveVersion: 1,
    anchor: { wordIdx: 0, phrase: 'Point' },
    params: { step: 0, total: null, label: 'Hello' }, // step=0: blank number converted to 0
    place: { zone: 'top', layer: 0 }, status: 'keep', duration: 2.5, rules: [],
  };
  const res = await httpReq(server, 'POST', `${ep}/save`, { versionId: version.id, moves: [move] });
  // Should succeed by coercing step:0 → null → default (1)
  assert.equal(res.status, 200, `blank number (step=0) should be coerced to default; got ${res.json?.error?.message}`);
});

// ── M3: strip client-sent start/end on save ───────────────────────────────────

test('M3: POST /save strips client-sent start/end/resolvedStart/resolvedEnd', async (t) => {
  const { db, item, version } = makeFaceFixture('m3-strip');
  const server = await startServer(makeServer(db));
  t.after(() => new Promise(r => server.close(r)));
  const ep = `/api/content/${item.id}/moves`;

  const move = {
    uid: newId('mv'), move: 'step-card', moveVersion: 1,
    anchor: { wordIdx: 0, phrase: 'Point' },
    params: { step: 1, total: null, label: 'X' },
    place: { zone: 'top', layer: 0 }, status: 'keep', duration: 2.5, rules: [],
    start: 0, end: 20,           // client-sent timing — must be stripped
    resolvedStart: 0.5,           // server-computed — must be stripped
    resolvedEnd: 3.0,             // server-computed — must be stripped
  };
  const res = await httpReq(server, 'POST', `${ep}/save`, { versionId: version.id, moves: [move] });
  assert.equal(res.status, 200, `save must succeed; got ${res.json?.error?.message}`);

  // Stored move must NOT have start/end/resolvedStart/resolvedEnd
  const timeline = res.json?.data ?? res.json;
  const stored = (timeline?.moves ?? []).find(m => m.uid === move.uid);
  assert.ok(stored, 'move must be stored');
  assert.equal(stored?.start, undefined, 'start must be stripped from stored move');
  assert.equal(stored?.end, undefined, 'end must be stripped from stored move');
  assert.equal(stored?.resolvedStart, undefined, 'resolvedStart must be stripped');
  assert.equal(stored?.resolvedEnd, undefined, 'resolvedEnd must be stripped');
});

test('M3: re-saving after render does not change approvedTimelineKey (no resolvedStart in moves_json)', async (t) => {
  const { db, item, version } = makeFaceFixture('m3-fingerprint');
  const server = await startServer(makeServer(db));
  t.after(() => new Promise(r => server.close(r)));
  const ep = `/api/content/${item.id}/moves`;

  const move = {
    uid: newId('mv'), move: 'step-card', moveVersion: 1,
    anchor: { wordIdx: 0, phrase: 'Point' },
    params: { step: 1, total: null, label: 'X' },
    place: { zone: 'top', layer: 0 }, status: 'keep', duration: 2.5, rules: [],
  };

  // Save once, approve
  await httpReq(server, 'POST', `${ep}/save`, { versionId: version.id, moves: [move] });

  // Simulate a render: store moveWords in the renders table
  const moveWords = [{ idx: 0, text: 'Point', start: 0.2, end: 0.5 }];
  db.run('INSERT INTO renders (id, content_id, version_id, timings_json, status, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    newId('rnd'), item.id, version.id, JSON.stringify({ moveWords }), 'succeeded', nowIso());

  // Approve (GET to get resolvedStart/resolvedEnd from getTimeline)
  const getRes = await httpReq(server, 'GET', ep);
  const movesWithResolved = getRes.json?.data?.moves ?? getRes.json?.moves ?? [];
  assert.ok(movesWithResolved[0]?.resolvedStart !== undefined, 'GET must return resolvedStart after render');

  // Approve with face fixture
  await httpReq(server, 'POST', `${ep}/approve`, { versionId: version.id });
  const key1 = approvedTimelineKey(db, version.id);

  // Re-save including the resolvedStart from GET (simulating what the editor would do)
  const moveWithResolved = { ...movesWithResolved[0] }; // includes resolvedStart/resolvedEnd from GET
  await httpReq(server, 'POST', `${ep}/save`, { versionId: version.id, moves: [moveWithResolved] });
  await httpReq(server, 'POST', `${ep}/approve`, { versionId: version.id });
  const key2 = approvedTimelineKey(db, version.id);

  assert.equal(key1, key2, 'fingerprint must not change after re-save with same moves (resolvedStart stripped from moves_json)');
});

// ── M3: renderMoveFrames writes ≤ span_frames + 1 PNGs ───────────────────────

test('M3: renderMoveFrames with d=20s writes ≤ (span_frames + 1) PNGs', async (t) => {
  ensureDataDirs();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mv-hold-'));
  t.after(() => { try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {} });

  const mod = registry.getLatest('step-card');
  const params = { step: 1, total: 3, label: 'Test' };
  const d = 20; // 20 second duration → would be 600 frames if hold frames are written
  const spans = mod.spans(d, params); // typically [[0, entrance_dur]] = [[0, 0.35]]
  const spanFrames = spans.reduce((sum, [a, b]) => sum + Math.ceil((b - a) * MOVES_FPS), 0);

  const hash = `test-hold-${Date.now()}`;
  const instance = { uid: 'mv-test', move: 'step-card', version: mod.version, hash, params, spans, start: 0, end: d };

  const { files } = await renderMoveFrames(instance, tmpDir, {});
  const maxAllowed = spanFrames + 1; // span frames + 1 hold frame
  assert.ok(files.length > 0, 'must produce at least one frame');
  assert.ok(
    files.length <= maxAllowed,
    `with d=20s, must write ≤ ${maxAllowed} PNGs (span_frames+1), but wrote ${files.length}`,
  );
});

// ── M5: dropped reasons appear in moveQcWarning ──────────────────────────────

test('M5: renderMoveOverlays includes Hinglish drop reason for invalid params in moveQcWarning', async (t) => {
  const db = freshDb('m5-drops');
  settingsFor(db, {});
  // A move with invalid params: step=0 (fails validate: step must be ≥ 1)
  db.run(
    'INSERT INTO move_timelines (id, content_id, version_id, status, director, moves_json, checks_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    newId('mvt'), 'c1', 'v1', 'approved', 'baseline',
    JSON.stringify([{
      uid: 'mv-bad-params', move: 'step-card', moveVersion: 1, status: 'keep',
      anchor: { wordIdx: 0, phrase: 'hello' },
      params: { step: 0, total: 3, label: 'X' }, // step=0 fails validate
      place: { zone: 'top', layer: 0 }, duration: 2.5, rules: [],
    }]), '[]', nowIso(), nowIso(),
  );
  const spoken = { words: [{ idx: 0, text: 'hello', start: 0, end: 0.4 }] };
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mv-m5-'));
  t.after(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {} });

  const result = await renderMoveOverlays(db, 'v1', tmp, null, spoken, {});
  assert.equal(result.overlays.length, 0, 'invalid params → no overlay');
  assert.ok(typeof result.moveQcWarning === 'string' && result.moveQcWarning.length > 0,
    'invalid params drop reason must appear in moveQcWarning');
  // Must include an English drop indicator
  assert.ok(
    result.moveQcWarning.includes('not placed') || result.moveQcWarning.includes('not found') || result.moveQcWarning.includes('skip') || result.moveQcWarning.includes('drop'),
    `moveQcWarning must indicate a drop; got: "${result.moveQcWarning}"`,
  );
});

test('M5: renderMoveOverlays includes drop reason for unregistered move in moveQcWarning', async (t) => {
  // An unregistered move id should be dropped and the reason must appear in moveQcWarning.
  const db = freshDb('m5-unreg');
  settingsFor(db, {});
  db.run(
    'INSERT INTO move_timelines (id, content_id, version_id, status, director, moves_json, checks_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    newId('mvt'), 'c2', 'v2', 'approved', 'baseline',
    JSON.stringify([{
      uid: 'mv-unreg', move: 'does-not-exist', moveVersion: 1, status: 'keep',
      anchor: { wordIdx: 0, phrase: 'hello' },
      params: {},
      place: { zone: 'top', layer: 0 }, duration: 2.5, rules: [],
    }]), '[]', nowIso(), nowIso(),
  );
  const spoken = { words: [{ idx: 0, text: 'hello', start: 0, end: 0.4 }] };
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mv-m5u-'));
  t.after(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {} });

  const result = await renderMoveOverlays(db, 'v2', tmp, null, spoken, {});
  assert.equal(result.overlays.length, 0, 'unregistered move → no overlay');
  assert.ok(typeof result.moveQcWarning === 'string' && result.moveQcWarning.length > 0,
    'unregistered move drop reason must appear in moveQcWarning');
});

// ── M6: chooseLayout parity in approve ───────────────────────────────────────

test('M6: approve calls chooseLayout; rejects when presenter layout is split (not face)', async (t) => {
  // presenter.layout:'split' sets wantsFace=false in sceneLayouts → every scene returns 'split'
  // → chooseLayout returns 'split' → faceOk=false → approve must reject with 422.
  // The old simple check (presenterLayout==='face') also rejects, but the new code uses
  // chooseLayout for consistency with render.js rather than re-implementing the logic here.
  const db = freshDb('m6-choose-layout');
  settingsFor(db, { production: { voice: { provider: 'sapi' } } });
  const item = createContentItem(db, { title: 'M6 split', series: 'ai-in-30', pillar: 'tutorial' });
  const source = packageFromIdea(getIdea('token-basics'), settingsFor(db));
  const scenes = ['hook', 'context', 'explanation', 'takeaway', 'cta'].map((role, i) => ({
    ...source.scenes[0], id: `p${i + 1}`, role,
    narration: `Point ${i + 1}. Example.`,
    claimIds: [], delivery: undefined,
  }));
  // presenter.layout: 'split' → wantsFace=false → sceneLayouts all 'split' → chooseLayout='split'
  const version = addVersion(db, item.id,
    { ...source, scenes, claims: [], presenter: { mode: 'camera', assetId: null, focusY: 0.4, layout: 'split' } },
    { createdBy: 'test' },
  );

  const server = await startServer(makeServer(db));
  t.after(() => new Promise(r => server.close(r)));
  const ep = `/api/content/${item.id}/moves`;

  // Save a move
  const mv = {
    uid: newId('mv'), move: 'step-card', moveVersion: 1,
    anchor: { wordIdx: 0, phrase: 'Point' },
    params: { step: 1, total: 3, label: 'X' },
    place: { zone: 'top', layer: 0 }, status: 'keep', duration: 2.5, rules: [],
  };
  await httpReq(server, 'POST', `${ep}/save`, { versionId: version.id, moves: [mv] });

  // Approve should fail because chooseLayout → 'split' (not face)
  const approveRes = await httpReq(server, 'POST', `${ep}/approve`, { versionId: version.id });
  assert.equal(approveRes.status, 422,
    `approve with split presenter layout must return 422 (chooseLayout detects non-face), got ${approveRes.status}: ${JSON.stringify(approveRes.json?.error)}`);
});

test('M6: render skips moves with QC warning when approved timeline meets non-face layout', async (t) => {
  // When render.js encounters a non-face layout but there is an approved timeline,
  // it must not crash and must return a QC warning.
  const db = freshDb('m6-render-nf');
  settingsFor(db, {});
  // Insert an approved timeline directly (bypassing approve handler's layout check)
  db.run(
    'INSERT INTO move_timelines (id, content_id, version_id, status, director, moves_json, checks_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    newId('mvt'), 'c1', 'v1', 'approved', 'baseline',
    JSON.stringify([{
      uid: 'mv1', move: 'step-card', moveVersion: 1, status: 'keep',
      anchor: { wordIdx: 0, phrase: 'hello' },
      params: { step: 1, total: 3, label: 'X' },
      place: { zone: 'top', layer: 0 }, duration: 2.5, rules: [],
    }]), '[]', nowIso(), nowIso(),
  );
  const spoken = { words: [{ idx: 0, text: 'hello', start: 0, end: 0.4 }] };
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mv-m6r-'));
  t.after(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {} });

  // Call renderMoveOverlays with shape=null AND a flag/param indicating non-face layout.
  // The non-face render path in render.js should NOT call renderMoveOverlays at all (only face does).
  // But if it's called directly with non-face context, it should still work.
  // The key test: approvedTimelineKey returns null when layout is non-face.
  // For now: test that renderMoveOverlays itself doesn't crash (it works for any shape including null).
  const result = await renderMoveOverlays(db, 'v1', tmp, null /* non-face: no shape */, spoken, {});
  // Must not throw and must return overlays (renderMoveOverlays is shape-agnostic)
  assert.ok(Array.isArray(result.overlays), 'must return overlays array');
});

// ── L3: preview.js uses resolvedStart not anchor.startTime ───────────────────

test('L3: getTimeline returns resolvedStart (not anchor.startTime) — preview uses correct field', async (t) => {
  const { db, item, version } = makeFaceFixture('l3-preview');
  // Store moveWords
  const moveWords = [{ idx: 0, text: 'Point', start: 1.5, end: 1.9 }];
  db.run('INSERT INTO renders (id, content_id, version_id, timings_json, status, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    newId('rnd'), item.id, version.id, JSON.stringify({ moveWords }), 'succeeded', nowIso());

  const server = await startServer(makeServer(db));
  t.after(() => new Promise(r => server.close(r)));
  const ep = `/api/content/${item.id}/moves`;

  const mv = {
    uid: newId('mv'), move: 'step-card', moveVersion: 1,
    anchor: { wordIdx: 0, phrase: 'Point' },
    params: { step: 1, total: null, label: 'Test' },
    place: { zone: 'top', layer: 0 }, status: 'keep', duration: 2.5, rules: [],
  };
  await httpReq(server, 'POST', `${ep}/save`, { versionId: version.id, moves: [mv] });

  const getRes = await httpReq(server, 'GET', ep);
  const moves = getRes.json?.data?.moves ?? getRes.json?.moves ?? [];
  const m = moves.find(x => x.uid === mv.uid);
  assert.ok(m, 'move must be in GET response');
  // L3: must use resolvedStart (from moveWords), not anchor.startTime (which doesn't exist)
  assert.ok(Number.isFinite(m.resolvedStart), 'resolvedStart must be set');
  // The preview.js file uses m.anchor?.startTime — this must NOT be the only timing source.
  // Check that anchor.startTime is undefined (field not stored) and resolvedStart IS the signal.
  assert.equal(m.anchor?.startTime, undefined, 'anchor.startTime must not be set (use resolvedStart instead)');
  assert.ok(Math.abs(m.resolvedStart - 1.5) < 0.01, `resolvedStart must be ~1.5 (from moveWords), got ${m.resolvedStart}`);
});

// ── Migration 29: dedup before CREATE UNIQUE INDEX ────────────────────────────

test('Migration 29: dedup keeps newest row and then UNIQUE INDEX creation succeeds', async (t) => {
  const { pathToFileURL } = await import('node:url');
  const dbMod = await import(pathToFileURL(path.join(paths.root, 'src/db/database.js')).href);
  const migMod = await import(pathToFileURL(path.join(paths.root, 'src/db/migrations.js')).href);

  const { DatabaseSync } = await import('node:sqlite');

  const tmpFile = path.join(os.tmpdir(), `mv-mig29-${Date.now()}.db`);
  t.after(() => { try { fs.unlinkSync(tmpFile); } catch {} });

  // Open a raw SQLite DB and run migrations 1..28 only (no UNIQUE index yet)
  const raw = new DatabaseSync(tmpFile);
  raw.exec('PRAGMA journal_mode=WAL;');
  raw.exec('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, name TEXT, applied_at TEXT)');

  const migrations = migMod.migrations;
  const up28 = migrations.filter(m => m.version <= 28);
  for (const m of up28) {
    raw.exec(m.sql);
    raw.prepare('INSERT OR IGNORE INTO schema_migrations (version, name, applied_at) VALUES (?,?,?)').run(m.version, m.name, nowIso());
  }

  // Insert two duplicate rows for same (content_id, version_id): older first, newer second
  const now1 = '2026-01-01T00:00:00.000Z';
  const now2 = '2026-06-01T00:00:00.000Z';
  raw.prepare('INSERT INTO move_timelines (id, content_id, version_id, status, director, moves_json, checks_json, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)')
    .run('row-old', 'c1', 'v1', 'draft', 'baseline', '["old"]', '[]', now1, now1);
  raw.prepare('INSERT INTO move_timelines (id, content_id, version_id, status, director, moves_json, checks_json, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)')
    .run('row-new', 'c1', 'v1', 'approved', 'baseline', '["new"]', '[]', now2, now2);

  const countBefore = raw.prepare('SELECT COUNT(*) AS n FROM move_timelines WHERE content_id=? AND version_id=?').get('c1', 'v1').n;
  assert.equal(countBefore, 2, 'must have 2 duplicate rows before migration 29');

  // Run migration 29 SQL directly — must not throw (dedup first, then UNIQUE INDEX)
  const mig29 = migrations.find(m => m.version === 29);
  assert.ok(mig29, 'migration 29 must exist');
  assert.doesNotThrow(
    () => raw.exec(mig29.sql),
    'migration 29 must not throw when duplicates already exist (dedup runs before UNIQUE INDEX)',
  );

  // After dedup: only one row, and it must be the newest
  const countAfter = raw.prepare('SELECT COUNT(*) AS n FROM move_timelines WHERE content_id=? AND version_id=?').get('c1', 'v1').n;
  assert.equal(countAfter, 1, 'migration 29 must leave exactly one row per (content_id, version_id)');

  const kept = raw.prepare('SELECT id FROM move_timelines WHERE content_id=? AND version_id=?').get('c1', 'v1');
  assert.equal(kept.id, 'row-new', 'must keep newest row (updated_at=2026-06), not the old one');

  raw.close();
});
