// TDD for remaining items: M2, M6, M7, L1, L3, L4, L5.
// All tests below are RED on unpatched code; each must fail before the fix.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import os from 'node:os';
import { freshDb, settingsFor } from './helpers.js';
import { createContentItem, addVersion } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { paths, ensureDataDirs } from '../src/config.js';
import { createRouter, ok as httpOk, fail as httpFail, send } from '../src/web/http.js';
import { registerMoves } from '../src/web/api-moves.js';
import { newId, nowIso } from '../src/core/util.js';
import { moveHash, cacheHit, storeFrames, hardLinkFrames, moveCacheDir } from '../src/moves/cache.js';

// ── shared fixture helpers ────────────────────────────────────────────────────

function makeFixture(name) {
  const db = freshDb(name);
  settingsFor(db, { production: { voice: { provider: 'sapi' } } });
  const item = createContentItem(db, { title: 'Remaining test', series: 'ai-in-30', pillar: 'tutorial' });
  const source = packageFromIdea(getIdea('token-basics'), settingsFor(db));
  const scenes = ['hook', 'context', 'explanation', 'takeaway', 'cta'].map((role, i) => ({
    ...source.scenes[0], id: `p${i + 1}`, role,
    narration: `Word${i + 1}a Word${i + 1}b Word${i + 1}c yeh example hai.`,
    claimIds: [], delivery: undefined,
  }));
  const version = addVersion(db, item.id,
    { ...source, scenes, claims: [], presenter: { mode: 'none', assetId: null, focusY: 0.4 } },
    { createdBy: 'test' },
  );
  return { db, item, version, scenes };
}

function makeFaceFixture(name) {
  const db = freshDb(name);
  settingsFor(db, { production: { voice: { provider: 'sapi' } } });
  const item = createContentItem(db, { title: 'Face test', series: 'ai-in-30', pillar: 'tutorial' });
  const source = packageFromIdea(getIdea('token-basics'), settingsFor(db));
  const scenes = ['hook', 'context', 'explanation', 'takeaway', 'cta'].map((role, i) => ({
    ...source.scenes[0], id: `p${i + 1}`, role,
    narration: `Word${i + 1}a Word${i + 1}b yeh example hai.`,
    claimIds: [], delivery: undefined,
  }));
  // mode:'camera' + assetId:null is valid (presenter exists, layout:face triggers face render).
  const version = addVersion(db, item.id,
    { ...source, scenes, claims: [], presenter: { mode: 'camera', assetId: null, focusY: 0.4, layout: 'face' } },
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

function startServer(server) {
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

function validMove(overrides = {}) {
  return {
    uid: newId('mv'),
    move: 'step-card',
    moveVersion: 1,
    anchor: { wordIdx: 2, phrase: 'Word1c' },
    params: { step: 1, total: 3, label: 'Step' },
    place: { zone: 'top', layer: 0 },
    status: 'keep',
    duration: 2.5,
    rules: [],
    ...overrides,
  };
}

// ── M2: paramsSchema descriptor format ───────────────────────────────────────

test('M2: step-card has paramsSchema with descriptor-format entries', async () => {
  const { pathToFileURL } = await import('node:url');
  const libFile = path.join(paths.root, 'src/moves/lib/step-card.js');
  const mod = await import(pathToFileURL(libFile).href);
  const schema = mod.move.paramsSchema;
  assert.ok(schema && typeof schema === 'object', 'paramsSchema must exist');
  // step must be a number descriptor with default
  assert.equal(schema.step?.type, 'number', 'step must have type:number');
  assert.equal(typeof schema.step?.default, 'number', 'step.default must be a number');
  assert.ok(typeof schema.step?.label === 'string', 'step.label must be a string');
});

test('M2: progress-chip has paramsSchema with number descriptors', async () => {
  const { pathToFileURL } = await import('node:url');
  const libFile = path.join(paths.root, 'src/moves/lib/progress-chip.js');
  const mod = await import(pathToFileURL(libFile).href);
  const schema = mod.move.paramsSchema;
  assert.ok(schema && typeof schema === 'object', 'paramsSchema must exist on progress-chip');
  assert.equal(schema.current?.type, 'number');
  assert.equal(schema.total?.type, 'number');
});

test('M2: count-up has paramsSchema with number descriptors', async () => {
  const { pathToFileURL } = await import('node:url');
  const libFile = path.join(paths.root, 'src/moves/lib/count-up.js');
  const mod = await import(pathToFileURL(libFile).href);
  const schema = mod.move.paramsSchema;
  assert.ok(schema && typeof schema === 'object', 'paramsSchema must exist on count-up');
  assert.equal(schema.from?.type, 'number');
  assert.equal(schema.to?.type, 'number');
});

test('M2: dropped reasons from render appear in moveQcWarning (phrase mismatch triggers re-anchor fail)', async () => {
  // When a move's phrase is not found near its wordIdx, the move is dropped and
  // the reason must appear in moveQcWarning.
  const { renderMoveOverlays } = await import('../src/moves/index.js');
  const db = freshDb('m2-drops');
  settingsFor(db, {});
  // anchor.wordIdx=0 exists ("hello") but phrase="zoink" matches nothing nearby → re-anchor fails
  db.run(
    'INSERT INTO move_timelines (id, content_id, version_id, status, director, moves_json, checks_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    newId('mvt'), 'c1', 'v1', 'approved', 'baseline',
    JSON.stringify([{
      uid: 'mv-bad', move: 'step-card', moveVersion: 1, status: 'keep',
      anchor: { wordIdx: 0, phrase: 'zoink' }, // "hello" is at idx 0 but phrase mismatches
      params: { step: 1, total: 3, label: 'X' },
      place: { zone: 'top', layer: 0 }, duration: 2.5, rules: [],
      start: 0, end: 2.5,
    }]), '[]', nowIso(), nowIso(),
  );
  const spoken = {
    words: [
      { idx: 0, text: 'hello', start: 0, end: 0.4 },
      { idx: 1, text: 'world', start: 0.5, end: 0.9 },
    ],
  };
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mv-drop-'));
  try {
    const result = await renderMoveOverlays(db, 'v1', tmp, null, spoken, {});
    // The move should be skipped (phrase not found) and the warning must be set
    assert.equal(result.overlays.length, 0, 'phrase mismatch → no overlays');
    assert.ok(typeof result.moveQcWarning === 'string', 'moveQcWarning must be a string');
    assert.ok(result.moveQcWarning.length > 0, 'moveQcWarning must explain the drop reason');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

// ── M6: refuse approve for non-face presenter ─────────────────────────────────

test('M6: approve returns 422 when presenter mode is none (no face layout)', async (t) => {
  const { db, item, version } = makeFixture('m6-noapprove');
  // version has presenter.mode = 'none' (set in makeFixture)
  const pkg = JSON.parse(db.get('SELECT package_json FROM content_versions WHERE id = ?', version.id).package_json);
  assert.equal(pkg.presenter?.mode, 'none', 'fixture must have presenter.mode=none');

  // First save a valid move
  const server = await startServer(makeServer(db));
  t.after(() => new Promise((r) => server.close(r)));
  const ep = `/api/content/${item.id}/moves`;
  const saveRes = await httpReq(server, 'POST', `${ep}/save`, {
    versionId: version.id, moves: [validMove()],
  });
  assert.equal(saveRes.status, 200, `save should succeed but got ${saveRes.json?.error?.message}`);

  // Approving a timeline when presenter is not face-layout must fail
  const approveRes = await httpReq(server, 'POST', `${ep}/approve`, { versionId: version.id });
  assert.equal(approveRes.status, 422, `approve with non-face layout must return 422, got ${approveRes.status}`);
  assert.ok(approveRes.json?.error?.message?.toLowerCase().includes('face'), 'error must mention face layout');
});

test('M6: approve succeeds when presenter mode is clip with face layout', async (t) => {
  const { db, item, version } = makeFaceFixture('m6-faceapprove');
  const server = await startServer(makeServer(db));
  t.after(() => new Promise((r) => server.close(r)));
  const ep = `/api/content/${item.id}/moves`;
  const saveRes = await httpReq(server, 'POST', `${ep}/save`, {
    versionId: version.id, moves: [validMove()],
  });
  assert.equal(saveRes.status, 200);
  const approveRes = await httpReq(server, 'POST', `${ep}/approve`, { versionId: version.id });
  assert.equal(approveRes.status, 200, `approve with face layout must succeed, got ${approveRes.status}: ${JSON.stringify(approveRes.json?.error)}`);
});

// ── M7: moveSpoken built for every layout (extracted pure helper) ─────────────

test('M7: buildMoveSpoken returns word list for any set of scenes+words', async () => {
  // buildMoveSpoken must be exported from render.js (or a helper module)
  // and must work regardless of layout type.
  const { buildMoveSpoken } = await import('../src/media/render.js').catch(() => ({ buildMoveSpoken: null }));
  if (!buildMoveSpoken) {
    // Not yet exported — test fails as expected (RED)
    assert.fail('buildMoveSpoken must be exported from src/media/render.js');
  }
  const scenes = [
    { narration: 'hello world' },
    { narration: 'foo bar' },
  ];
  const wordsOf = (i) => {
    if (i === 0) return [{ text: 'hello', start: 0, end: 0.3 }, { text: 'world', start: 0.4, end: 0.7 }];
    return null; // scene 1 has no timing → words counted from narration
  };
  const result = buildMoveSpoken(scenes, wordsOf);
  assert.ok(result, 'must return a result');
  assert.ok(Array.isArray(result.words), 'must have words array');
  // Scene 0: 2 words with timing (idx 0, 1)
  // Scene 1: 0 timing words → 2 narration words counted → idx advances by 2 (2, 3)
  assert.equal(result.words.length, 2, 'only scene 0 has real timing — scene 1 contributes idx count but no words');
  assert.equal(result.words[0].idx, 0);
  assert.equal(result.words[1].idx, 1);
  assert.equal(result.words[0].text, 'hello');
});

// ── L1: cacheHit checks meta.json sentinel ────────────────────────────────────

test('L1: cacheHit returns false when frames exist but meta.json is absent (partial render)', (t) => {
  ensureDataDirs();
  const hash = moveHash('partial-render', 1, { x: 7 }, { w: 100, h: 40 }, 30, { partial: true });
  const cacheDir = moveCacheDir(hash);
  t.after(() => { try { fs.rmSync(cacheDir, { recursive: true, force: true }); } catch {} });

  // Simulate a partial render: frames are present but meta.json was never written
  fs.mkdirSync(cacheDir, { recursive: true });
  fs.writeFileSync(path.join(cacheDir, `mv_${hash.slice(0, 8)}_0000.png`), Buffer.from([0x89, 0x50, 0x4E, 0x47]));
  // No meta.json written — cacheHit must return false
  assert.equal(cacheHit(hash), false, 'cacheHit must return false when meta.json is absent (partial write)');
});

test('L1: hardLinkFrames falls back to copyFile on EXDEV (cross-volume)', (t) => {
  ensureDataDirs();
  const hash = moveHash('exdev-test', 1, {}, { w: 50, h: 50 }, 30, {});
  const cacheDir = moveCacheDir(hash);
  const renderDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mv-exdev-'));
  t.after(() => {
    try { fs.rmSync(cacheDir, { recursive: true, force: true }); } catch {}
    try { fs.rmSync(renderDir, { recursive: true, force: true }); } catch {}
  });

  // Populate cache with a frame
  const pattern = `mv_${hash.slice(0, 8)}_%04d.png`;
  const srcFrame = path.join(cacheDir, `mv_${hash.slice(0, 8)}_0000.png`);
  fs.mkdirSync(cacheDir, { recursive: true });
  fs.writeFileSync(srcFrame, Buffer.from([0x89, 0x50, 0x4E, 0x47]));
  // Write meta.json so cacheHit is true
  fs.writeFileSync(path.join(cacheDir, 'meta.json'),
    JSON.stringify({ hash, count: 1, at: new Date().toISOString() }));

  // Patch fs.linkSync to throw EXDEV on first call
  const origLink = fs.linkSync;
  let exdevThrown = false;
  fs.linkSync = (src, dest) => {
    if (!exdevThrown) {
      exdevThrown = true;
      const err = new Error('cross-device link not permitted');
      err.code = 'EXDEV';
      throw err;
    }
    return origLink(src, dest);
  };
  t.after(() => { fs.linkSync = origLink; });

  // hardLinkFrames must not throw; it must fall back to copyFile
  let count;
  assert.doesNotThrow(() => {
    count = hardLinkFrames(hash, renderDir, pattern);
  }, 'EXDEV must not propagate — hardLinkFrames must fall back to copyFile');
  assert.ok(count > 0, 'must have linked/copied at least one frame');
  assert.ok(fs.existsSync(path.join(renderDir, `mv_${hash.slice(0, 8)}_0000.png`)), 'frame must be in renderDir after fallback');
});

// ── L3: GET /moves returns resolvedStart/resolvedEnd per move ────────────────

test('L3: GET /moves returns resolvedStart and resolvedEnd for each move when moveWords exist', async (t) => {
  const { db, item, version } = makeFaceFixture('l3-resolved');

  // Store moveWords in a fake render (simulating what render.js stores)
  const moveWords = [
    { idx: 0, text: 'Word1a', start: 0.0, end: 0.3 },
    { idx: 1, text: 'Word1b', start: 0.4, end: 0.7 },
    { idx: 2, text: 'Word1c', start: 0.8, end: 1.1 },
    { idx: 3, text: 'yeh',   start: 1.2, end: 1.5 },
  ];
  db.run(
    'INSERT INTO renders (id, content_id, version_id, timings_json, status, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    newId('rnd'), item.id, version.id,
    JSON.stringify({ moveWords }), 'succeeded', nowIso(),
  );

  // Save a move anchored to wordIdx=2 (Word1c)
  const server = await startServer(makeServer(db));
  t.after(() => new Promise((r) => server.close(r)));
  const ep = `/api/content/${item.id}/moves`;

  const mv = validMove({ anchor: { wordIdx: 2, phrase: 'Word1c' } });
  await httpReq(server, 'POST', `${ep}/save`, { versionId: version.id, moves: [mv] });

  // GET must return the move with resolvedStart / resolvedEnd from the stored moveWords
  const getRes = await httpReq(server, 'GET', ep);
  assert.equal(getRes.status, 200);
  const moves = getRes.json?.moves ?? getRes.json?.data?.moves ?? [];
  const m = moves.find((x) => x.uid === mv.uid);
  assert.ok(m, 'move must appear in GET response');
  assert.ok(Number.isFinite(m.resolvedStart), `resolvedStart must be a number, got ${m.resolvedStart}`);
  assert.ok(Number.isFinite(m.resolvedEnd), `resolvedEnd must be a number, got ${m.resolvedEnd}`);
  // wordIdx=2 → Word1c starts at 0.8
  assert.ok(Math.abs(m.resolvedStart - 0.8) < 0.01, `resolvedStart must be ~0.8, got ${m.resolvedStart}`);
});

// ── L4: UNIQUE constraint on move_timelines ──────────────────────────────────

test('L4: move_timelines has UNIQUE(content_id, version_id) constraint', (t) => {
  const db = freshDb('l4-unique');
  // Try to insert two rows with the same content_id + version_id — second must throw
  const now = nowIso();
  db.run(
    'INSERT INTO move_timelines (id, content_id, version_id, status, director, moves_json, checks_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    newId('mvt'), 'c1', 'v1', 'draft', 'baseline', '[]', '[]', now, now,
  );
  assert.throws(
    () => db.run(
      'INSERT INTO move_timelines (id, content_id, version_id, status, director, moves_json, checks_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      newId('mvt'), 'c1', 'v1', 'draft', 'baseline', '[]', '[]', now, now,
    ),
    /UNIQUE|unique/i,
    'second insert with same (content_id, version_id) must fail with UNIQUE violation',
  );
});

test('L4: checks_json default is an empty array literal (not object)', (t) => {
  const db = freshDb('l4-checks-default');
  const now = nowIso();
  db.run(
    'INSERT INTO move_timelines (id, content_id, version_id, status, director, moves_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    newId('mvt'), 'c2', 'v2', 'draft', 'baseline', '[]', now, now,
  );
  const row = db.get('SELECT checks_json FROM move_timelines WHERE content_id = ?', 'c2');
  assert.ok(row, 'row must exist');
  // Must parse as an array, not an object
  const parsed = JSON.parse(row.checks_json);
  assert.ok(Array.isArray(parsed), `checks_json default must parse as an array, got ${JSON.stringify(parsed)}`);
});

// ── L5: approve rejects empty timeline + content-based fingerprint ───────────

test('L5: approve rejects when timeline has zero keep-moves', async (t) => {
  const { db, item, version } = makeFaceFixture('l5-empty-approve');
  const server = await startServer(makeServer(db));
  t.after(() => new Promise((r) => server.close(r)));
  const ep = `/api/content/${item.id}/moves`;

  // Save an empty list
  await httpReq(server, 'POST', `${ep}/save`, { versionId: version.id, moves: [] });

  // Approve with empty timeline must be rejected
  const approveRes = await httpReq(server, 'POST', `${ep}/approve`, { versionId: version.id });
  assert.equal(approveRes.status, 422, `approving empty timeline must return 422, got ${approveRes.status}`);
  assert.ok(approveRes.json?.error?.message?.toLowerCase().includes('move'), 'error must mention moves');
});

test('L5: approvedTimelineKey is content-based (same moves_json → same key)', async () => {
  const { approvedTimelineKey } = await import('../src/moves/index.js');
  const db1 = freshDb('l5-fp-a');
  const db2 = freshDb('l5-fp-b');
  const movesJson = JSON.stringify([{ uid: 'mv1', move: 'step-card' }]);
  const now1 = '2026-01-01T00:00:00.000Z';
  const now2 = '2026-06-01T12:00:00.000Z'; // different time, same content
  db1.run(
    'INSERT INTO move_timelines (id, content_id, version_id, status, director, moves_json, checks_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    'id-a', 'c1', 'v1', 'approved', 'baseline', movesJson, '[]', now1, now1,
  );
  db2.run(
    'INSERT INTO move_timelines (id, content_id, version_id, status, director, moves_json, checks_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    'id-b', 'c1', 'v1', 'approved', 'baseline', movesJson, '[]', now2, now2,
  );
  const key1 = approvedTimelineKey(db1, 'v1');
  const key2 = approvedTimelineKey(db2, 'v1');
  assert.equal(key1, key2, 'same moves content must produce same fingerprint regardless of id/timestamp');
});
