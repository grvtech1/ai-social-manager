// End-to-end test: real director propose → POST suggest → save as-is → approve → renderMoveOverlays
//
// This test uses REAL director output with NO hand-written moves.
// It exposes four bugs in the unpatched code:
//   H2: suggest returns no uid/status → save fails with 422
//   H3: move duration uses anchor-word length (~0.3s), not director's duration (≥1.5s)
//   H1: a move with status='drop' still produces an overlay (it must not)
//   H4: word lookup by array-position fails when idx doesn't align with position
//
// Assertions:
//   (a) save succeeds (200) when exactly what suggest returned is POSTed
//   (b) every kept overlay has (end - start) ≥ 1.5 s
//   (c) a move explicitly marked status='drop' produces NO overlay
//   (d) renderMoveOverlays never throws, even with a word-list mismatch
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { pathToFileURL } from 'node:url';
import { freshDb, settingsFor } from './helpers.js';
import { createContentItem, addVersion } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { createRouter, ok as httpOk, fail as httpFail, send } from '../src/web/http.js';
import { registerMoves } from '../src/web/api-moves.js';
import { renderMoveOverlays } from '../src/moves/index.js';
import { paths } from '../src/config.js';
import { newId, nowIso } from '../src/core/util.js';

// ── fixture script (ordinals + numbers so director fires) ─────────────────────
const HINGLISH_NARRATIONS = [
  'Pehla step mein GitHub account banao.',     // ordinal → step-card + progress-chip
  'Doosra step mein 50 hazaar users ka data dekho.',  // ordinal + number → step-card + count-up
  'Teesra step mein CI/CD pipeline set karo.',  // ordinal
  'Yahan 3 lakh subscribers hai target.',       // number → count-up
  'Chautha step mein monitoring add karo.',     // ordinal
];

// Realistic word timings: 0.35s per word, 0.08s gap, 0.4s between scenes
function makeTranscript(narrations) {
  const WDUR = 0.35; const WGAP = 0.08; const SGAP = 0.4;
  let t = 0.2;
  const words = [];
  for (const nar of narrations) {
    for (const tok of nar.trim().split(/\s+/).filter(Boolean)) {
      words.push({ text: tok, start: t, end: t + WDUR });
      t += WDUR + WGAP;
    }
    t += SGAP;
  }
  return words;
}

// ── DB + HTTP helpers ──────────────────────────────────────────────────────────

function makeFixture(name) {
  const db = freshDb(name);
  settingsFor(db, { production: { voice: { provider: 'sapi' } } });
  const item = createContentItem(db, { title: 'Real director E2E', series: 'ai-in-30', pillar: 'tutorial' });
  const source = packageFromIdea(getIdea('token-basics'), settingsFor(db));
  const scenes = HINGLISH_NARRATIONS.map((narration, i) => ({
    ...source.scenes[0], id: `p${i + 1}`,
    role: ['hook', 'context', 'explanation', 'takeaway', 'cta'][i],
    narration, claimIds: [], delivery: undefined,
  }));
  // M6: approve now requires face layout — use camera+face so the E2E approve step passes.
  const version = addVersion(db, item.id,
    { ...source, scenes, claims: [], presenter: { mode: 'camera', assetId: null, focusY: 0.4, layout: 'face' } },
    { createdBy: 'test' },
  );

  // Insert a presenter_video asset so buildMovesWordList uses real times
  const transcriptWords = makeTranscript(HINGLISH_NARRATIONS);
  db.run(
    `INSERT INTO assets (id,kind,path,original_name,sha256,origin,usage_rights,voice_consent,privacy_checked,content_id,meta_json,created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
    newId('ast'), 'presenter_video', '/fake/clip.mp4', 'clip.mp4', 'abc', 'user_upload', 'owned', 1, 1, item.id,
    JSON.stringify({ transcript: { source: 'asr', method: 'asr', words: transcriptWords } }),
    nowIso(),
  );

  return { db, item, version, scenes, transcriptWords };
}

function makeServer(db) {
  const router = createRouter();
  registerMoves(router, {
    db,
    getSettings: () => settingsFor(db),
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

// ── THE FAILING TEST ──────────────────────────────────────────────────────────

test('real-director e2e: suggest→save-as-is→approve→render (no hand-written moves)', async (t) => {
  const { db, item, version, scenes, transcriptWords } = makeFixture('real-dir-e2e');
  const server = makeServer(db);
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise(r => { server.closeAllConnections(); server.close(r); }));

  const id = encodeURIComponent(item.id);

  // ── Step 1: suggest ─────────────────────────────────────────────────────────
  const suggestRes = await httpReq(server, 'POST', `/api/content/${id}/moves/suggest`, {});
  assert.equal(suggestRes.status, 200, `suggest must return 200, got ${suggestRes.status}: ${JSON.stringify(suggestRes.json)}`);
  const suggestions = suggestRes.json.data.suggestions;
  assert.ok(Array.isArray(suggestions) && suggestions.length > 0,
    `director must return ≥1 suggestion for Hinglish script with ordinals; got ${JSON.stringify(suggestions)}`);

  // ── (a) save exactly what suggest returned (no uid/status added by test) ────
  // H2: on unpatched code, suggestions have no uid → validateMoves throws → 400
  const saveRes = await httpReq(server, 'POST', `/api/content/${id}/moves/save`, {
    versionId: version.id,
    moves: suggestions,   // RAW from director, no uid/status injected
  });
  assert.equal(saveRes.status, 200,
    `(a) save must succeed with raw director output; got ${saveRes.status}: ${JSON.stringify(saveRes.json?.error)}`);

  // ── (c) mark one move as 'drop', re-save ────────────────────────────────────
  // After H2 fix, suggestions have uid. We mark the LAST one as 'drop'.
  const savedMoves = saveRes.json.data.moves;
  assert.ok(savedMoves.length > 0, 'save must persist at least one move');
  const dropUid = savedMoves[savedMoves.length - 1].uid;
  const movesWithDrop = savedMoves.map((m) =>
    m.uid === dropUid ? { ...m, status: 'drop' } : m,
  );
  const reSaveRes = await httpReq(server, 'POST', `/api/content/${id}/moves/save`, {
    versionId: version.id,
    moves: movesWithDrop,
  });
  assert.equal(reSaveRes.status, 200, `re-save with drop must succeed: ${JSON.stringify(reSaveRes.json?.error)}`);

  // ── approve ─────────────────────────────────────────────────────────────────
  const approveRes = await httpReq(server, 'POST', `/api/content/${id}/moves/approve`, {
    versionId: version.id,
  });
  assert.equal(approveRes.status, 200, `approve must return 200: ${JSON.stringify(approveRes.json?.error)}`);
  assert.equal(approveRes.json.data.status, 'approved');

  // ── (b) + (c) + (d): renderMoveOverlays with real spoken ────────────────────
  // Build the spoken word list as render.js does: flat array with sequential idx
  const spoken = { words: transcriptWords.map((w, i) => ({ ...w, idx: i })) };

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'real-dir-e2e-'));
  t.after(() => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} });

  // (d) must not throw
  let result;
  try {
    result = await renderMoveOverlays(db, version.id, dir, null, spoken, {});
  } catch (err) {
    assert.fail(`(d) renderMoveOverlays must not throw: ${err.message}`);
  }

  assert.ok(result && typeof result === 'object', 'renderMoveOverlays must return an object');
  assert.ok(Array.isArray(result.overlays), 'result.overlays must be an array');
  // (b-pre) director suggestions must actually produce overlays — not silently empty
  assert.ok(
    result.overlays.length > 0,
    `(b) renderMoveOverlays must produce at least one overlay from director suggestions; got 0 (moveQcWarning=${result.moveQcWarning ?? 'null'})`,
  );

  // (b) every kept overlay must last ≥ 1.5 s
  const kept = movesWithDrop.filter((m) => m.status !== 'drop');
  // We can't map 1:1 (some might be dropped for layout), but at least one should be ≥ 1.5 s
  // if any kept move produced an overlay.
  for (const ov of result.overlays) {
    const dur = ov.end - ov.start;
    assert.ok(
      dur >= 1.5,
      `(b) overlay (start=${ov.start.toFixed(2)}, end=${ov.end.toFixed(2)}) lasts ${dur.toFixed(2)}s — must be ≥ 1.5s`,
    );
  }

  // (c) the drop move must NOT appear in overlays
  // We can't directly match overlay to move uid (overlays don't carry uid currently),
  // but we know the drop move is at a distinct anchor time. Verify the total overlay count
  // is ≤ kept.length (not including the dropped one).
  assert.ok(
    result.overlays.length <= kept.length,
    `(c) drop move must not render: got ${result.overlays.length} overlays but only ${kept.length} kept moves`,
  );
});

// ── (b) isolated: duration is applied from director, not anchor-word length ──

test('renderMoveOverlays: kept move lasts ≥ 1.5 s (director duration applied)', async (t) => {
  const { db, item, version, transcriptWords } = makeFixture('real-dir-dur');

  // Insert approved timeline with ONE keep move: word-anchored, duration=2.5 (director default)
  // The anchor word at idx=1 runs 0.20+0.35=0.55s → without fix, end-start ≈ 0.35s
  const moves = [{
    uid: newId('mv'),
    move: 'step-card',
    moveVersion: 1,
    anchor: { wordIdx: 1, phrase: 'step' },
    params: { step: 1, total: 3, label: 'Step' },
    place: { zone: 'top', layer: 0 },
    status: 'keep',
    duration: 2.5,
    rules: [],
  }];
  db.run(
    `INSERT INTO move_timelines (id,content_id,version_id,status,director,moves_json,checks_json,created_at,updated_at)
     VALUES (?,?,?,?,?,?,?,?,?)`,
    newId('mt'), item.id, version.id, 'approved', 'baseline',
    JSON.stringify(moves), '{}', nowIso(), nowIso(),
  );

  const spoken = { words: transcriptWords.map((w, i) => ({ ...w, idx: i })) };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dur-test-'));
  t.after(() => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} });

  const result = await renderMoveOverlays(db, version.id, dir, null, spoken, {});
  assert.ok(result.overlays.length >= 1, 'must produce at least one overlay');
  const dur = result.overlays[0].end - result.overlays[0].start;
  assert.ok(
    dur >= 1.5,
    `(b) overlay duration must be ≥ 1.5s; got ${dur.toFixed(3)}s (anchor-word end – start = move end without fix)`,
  );
});

// ── (c) isolated: status='drop' produces no overlay ──────────────────────────

test('renderMoveOverlays: status=drop produces no overlay', async (t) => {
  const { db, item, version, transcriptWords } = makeFixture('real-dir-drop');

  // One move with status='drop', word-anchored
  const moves = [{
    uid: newId('mv'),
    move: 'step-card',
    moveVersion: 1,
    anchor: { wordIdx: 1, phrase: 'step' },
    params: { step: 1, total: 3, label: 'Step' },
    place: { zone: 'top', layer: 0 },
    status: 'drop',   // <-- dropped
    duration: 2.5,
    rules: [],
  }];
  db.run(
    `INSERT INTO move_timelines (id,content_id,version_id,status,director,moves_json,checks_json,created_at,updated_at)
     VALUES (?,?,?,?,?,?,?,?,?)`,
    newId('mt'), item.id, version.id, 'approved', 'baseline',
    JSON.stringify(moves), '{}', nowIso(), nowIso(),
  );

  const spoken = { words: transcriptWords.map((w, i) => ({ ...w, idx: i })) };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'drop-test-'));
  t.after(() => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} });

  const result = await renderMoveOverlays(db, version.id, dir, null, spoken, {});
  assert.deepEqual(result.overlays, [],
    `(c) status='drop' move must produce no overlay; got ${result.overlays.length}`);
});

// ── H4 render: out-of-range wordIdx produces a QC warning, not a throw ────────

test('H4 render: renderMoveOverlays produces moveQcWarning for out-of-range wordIdx', async (t) => {
  const { db, item, version, transcriptWords } = makeFixture('h4-qc-warn');

  // Move anchored at wordIdx=999 (well beyond the word list)
  const moves = [{
    uid: newId('mv'),
    move: 'step-card',
    moveVersion: 1,
    anchor: { wordIdx: 999, phrase: 'missing' },
    params: { step: 1, total: 3, label: 'H4' },
    place: { zone: 'top', layer: 0 },
    status: 'keep',
    duration: 2.5,
    rules: [],
  }];
  db.run(
    `INSERT INTO move_timelines (id,content_id,version_id,status,director,moves_json,checks_json,created_at,updated_at)
     VALUES (?,?,?,?,?,?,?,?,?)`,
    newId('mt'), item.id, version.id, 'approved', 'baseline',
    JSON.stringify(moves), '[]', nowIso(), nowIso(),
  );

  const spoken = { words: transcriptWords.map((w, i) => ({ ...w, idx: i })) };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'h4-qcw-'));
  t.after(() => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} });

  const result = await renderMoveOverlays(db, version.id, dir, null, spoken, {});
  assert.equal(result.overlays.length, 0, 'H4: overlay must be skipped when wordIdx is out of range');
  assert.ok(
    typeof result.moveQcWarning === 'string' && result.moveQcWarning.length > 0,
    `H4: moveQcWarning must be set when a move is dropped for bad wordIdx; got: ${result.moveQcWarning}`,
  );
  // The warning must include an English drop indicator
  assert.ok(
    result.moveQcWarning.includes('not placed') || result.moveQcWarning.includes('not found') || result.moveQcWarning.includes('skipped'),
    `H4: warning must include drop indicator; got: "${result.moveQcWarning}"`,
  );
});

// ── (d) isolated: H4 — bad wordIdx (out of array bounds) must not throw ──────

test('renderMoveOverlays: bad anchor wordIdx skips gracefully (no throw)', async (t) => {
  const { db, item, version, transcriptWords } = makeFixture('real-dir-h4');

  // Move anchored at wordIdx=999 (doesn't exist in 3-word spoken list)
  const moves = [{
    uid: newId('mv'),
    move: 'step-card',
    moveVersion: 1,
    anchor: { wordIdx: 999, phrase: 'missing' },
    params: { step: 1, total: 3, label: 'Step' },
    place: { zone: 'top', layer: 0 },
    status: 'keep',
    duration: 2.5,
    rules: [],
  }];
  db.run(
    `INSERT INTO move_timelines (id,content_id,version_id,status,director,moves_json,checks_json,created_at,updated_at)
     VALUES (?,?,?,?,?,?,?,?,?)`,
    newId('mt'), item.id, version.id, 'approved', 'baseline',
    JSON.stringify(moves), '{}', nowIso(), nowIso(),
  );

  // Only 3 words in spoken — idx 999 won't exist
  const shortSpoken = {
    words: [
      { text: 'Pehla', start: 0.2, end: 0.55, idx: 0 },
      { text: 'step', start: 0.63, end: 0.98, idx: 1 },
      { text: 'hai', start: 1.06, end: 1.41, idx: 2 },
    ],
  };

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'h4-test-'));
  t.after(() => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} });

  let result;
  try {
    result = await renderMoveOverlays(db, version.id, dir, null, shortSpoken, {});
  } catch (err) {
    assert.fail(`(d) renderMoveOverlays must not throw on bad wordIdx: ${err.message}`);
  }
  // The overlay is simply skipped — overlays must be empty (or at worst empty + a warning)
  assert.ok(Array.isArray(result.overlays), 'must return overlays array even for bad anchor');
});
