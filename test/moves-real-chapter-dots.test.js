// End-to-end test: chapter phrase → director suggest → save → approve → renderMoveOverlays
//
// Tests the full real user path for chapter-dots:
//   1. Narration contains "chapter N" phrases.
//   2. Director suggest returns at least one chapter-dots proposal.
//   3. Save as-is succeeds.
//   4. Approve succeeds.
//   5. renderMoveOverlays (real function, empty move cache, real resvg) writes frames
//      and returns at least one chapter-dots overlay.
//
// FAILS if chapter-dots is not registered at startup in src/moves/index.js:
//   — an unregistered move is silently dropped, making overlays.length === 0.
//   — the explicit registry.getLatest() assertion fires first, naming the cause.
//
// Run with:
//   node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test \
//     --test-concurrency=1 test/moves-real-chapter-dots.test.js
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { freshDb, settingsFor } from './helpers.js';
import { createContentItem, addVersion } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { createRouter, fail as httpFail, send } from '../src/web/http.js';
import { registerMoves } from '../src/web/api-moves.js';
import { renderMoveOverlays } from '../src/moves/index.js';
import { registry } from '../src/moves/registry.js';
import { paths } from '../src/config.js';
import { newId, nowIso } from '../src/core/util.js';

// ── Narrations: contain chapter phrases detected by findChapter() in rules.js ──
// "chapter N"     → pattern 1 (literal chapter + digit)
// "pehla chapter" → pattern 2 (ordinal + chapter)
const CHAPTER_NARRATIONS = [
  'Aaj hum pehla chapter shuru karenge.',     // ordinal+chapter → chapter-dots current=1
  'Chapter 2 mein aapko concepts milenge.',   // literal "chapter 2" → chapter-dots current=2
  'Teesra chapter mein practice karo.',       // ordinal+chapter → chapter-dots current=3
];

// Realistic word timings: 0.35 s per word, 0.08 s gap, 0.4 s between scenes.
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
  const item = createContentItem(db, { title: 'Chapter-dots E2E', series: 'ai-in-30', pillar: 'tutorial' });
  const source = packageFromIdea(getIdea('token-basics'), settingsFor(db));
  const scenes = CHAPTER_NARRATIONS.map((narration, i) => ({
    ...source.scenes[0], id: `p${i + 1}`,
    role: ['hook', 'context', 'explanation'][i],
    narration, claimIds: [], delivery: undefined,
  }));
  // Use camera+face layout so the approve step does not fail on missing face layout check.
  const version = addVersion(db, item.id,
    { ...source, scenes, claims: [], presenter: { mode: 'camera', assetId: null, focusY: 0.4, layout: 'face' } },
    { createdBy: 'test' },
  );

  const transcriptWords = makeTranscript(CHAPTER_NARRATIONS);
  db.run(
    `INSERT INTO assets (id,kind,path,original_name,sha256,origin,usage_rights,voice_consent,privacy_checked,content_id,meta_json,created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
    newId('ast'), 'presenter_video', '/fake/clip.mp4', 'clip.mp4', 'abc', 'user_upload', 'owned', 1, 1, item.id,
    JSON.stringify({ transcript: { source: 'asr', method: 'asr', words: transcriptWords } }),
    nowIso(),
  );

  return { db, item, version, transcriptWords };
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

// ── THE TEST ──────────────────────────────────────────────────────────────────

test('chapter-dots real path: chapter phrase → suggest → save → approve → renderMoveOverlays overlay', async (t) => {
  // Guard: chapter-dots must be registered at startup (index.js import runs registration).
  // If chapter-dots is removed from src/moves/index.js, registry.getLatest() returns undefined
  // and this assertion fires BEFORE renderMoveOverlays silently drops the move.
  const cdModule = registry.getLatest('chapter-dots');
  assert.ok(
    cdModule != null,
    'chapter-dots must be registered at startup in src/moves/index.js; ' +
    'registry.getLatest("chapter-dots") returned null — add the import+register call back',
  );

  const { db, item, version, transcriptWords } = makeFixture('cd-real-path');
  const server = makeServer(db);
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise(r => { server.closeAllConnections(); server.close(r); }));

  const id = encodeURIComponent(item.id);

  // ── Step 1: suggest ─────────────────────────────────────────────────────────
  const suggestRes = await httpReq(server, 'POST', `/api/content/${id}/moves/suggest`, {});
  assert.equal(
    suggestRes.status, 200,
    `suggest must return 200; got ${suggestRes.status}: ${JSON.stringify(suggestRes.json)}`,
  );
  const suggestions = suggestRes.json.data.suggestions;
  assert.ok(
    Array.isArray(suggestions) && suggestions.length > 0,
    `director must return ≥1 suggestion for narration with chapter phrases; got ${JSON.stringify(suggestions)}`,
  );

  // Director must have proposed at least one chapter-dots move.
  const cdSuggestions = suggestions.filter((s) => s.move === 'chapter-dots');
  assert.ok(
    cdSuggestions.length >= 1,
    `director must propose chapter-dots for narration containing "chapter N" / "ordinal chapter" phrases; ` +
    `got moves: ${suggestions.map((s) => s.move).join(', ')}`,
  );

  // ── Step 2: save as-is ──────────────────────────────────────────────────────
  const saveRes = await httpReq(server, 'POST', `/api/content/${id}/moves/save`, {
    versionId: version.id,
    moves: suggestions,   // raw from director, no uid/status injected
  });
  assert.equal(
    saveRes.status, 200,
    `save must succeed with raw director output; got ${saveRes.status}: ${JSON.stringify(saveRes.json?.error)}`,
  );

  // ── Step 3: approve ─────────────────────────────────────────────────────────
  const approveRes = await httpReq(server, 'POST', `/api/content/${id}/moves/approve`, {
    versionId: version.id,
  });
  assert.equal(
    approveRes.status, 200,
    `approve must return 200: ${JSON.stringify(approveRes.json?.error)}`,
  );
  assert.equal(approveRes.json.data.status, 'approved');

  // ── Step 4: renderMoveOverlays (real function, empty move cache, real resvg) ─
  const spoken = { words: transcriptWords.map((w, i) => ({ ...w, idx: i })) };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cd-real-path-'));
  t.after(() => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} });

  let result;
  try {
    result = await renderMoveOverlays(db, version.id, dir, null, spoken, {});
  } catch (err) {
    assert.fail(`renderMoveOverlays must not throw for chapter-dots: ${err.message}`);
  }

  assert.ok(result && typeof result === 'object', 'renderMoveOverlays must return an object');
  assert.ok(Array.isArray(result.overlays), 'result.overlays must be an array');

  // At least one overlay must be produced (chapter-dots was kept, not dropped).
  // If chapter-dots is unregistered, it is silently dropped here and overlays.length === 0.
  assert.ok(
    result.overlays.length >= 1,
    `renderMoveOverlays must produce ≥1 overlay from chapter-dots suggestions; ` +
    `got 0 (moveQcWarning=${result.moveQcWarning ?? 'null'}) — ` +
    `check that chapter-dots is registered in src/moves/index.js`,
  );

  // No chapter-dots move should appear in the QC drop warnings.
  if (result.moveQcWarning) {
    assert.ok(
      !result.moveQcWarning.includes('chapter-dots'),
      `chapter-dots must not be dropped by renderMoveOverlays; QC warning: "${result.moveQcWarning}"`,
    );
  }

  // The frames for at least one overlay must have been written to the temp directory.
  const writtenFiles = fs.readdirSync(dir);
  assert.ok(
    writtenFiles.length >= 1,
    `renderMoveOverlays must write at least one PNG frame for the chapter-dots overlay; dir is empty`,
  );

  // Each overlay must have a duration >= 1.5 s (director default).
  for (const ov of result.overlays) {
    const dur = ov.end - ov.start;
    assert.ok(
      dur >= 1.5,
      `overlay (start=${ov.start.toFixed(2)}, end=${ov.end.toFixed(2)}) lasts ${dur.toFixed(2)}s — must be ≥ 1.5s`,
    );
  }
});
