// End-to-end test: attributed line → director suggest → save → approve → renderMoveOverlays
//
// Real user path for tape-label (quality bar #6), through the real HTTP routes and the real overlay renderer:
//   1. The narration has a source in the MIDDLE of a scene ("... Google ke mutabik ...").
//   2. Director suggest returns a tape-label whose text starts at the source name.
//   3. Save as-is, then approve.
//   4. renderMoveOverlays (the function renderContent calls for overlays) writes frames and returns the overlay.
// Own test file: the locked acceptance file inserts its timeline by hand and skips suggest, save and approve.
//
// Run with:
//   node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/moves-real-tape-label.test.js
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

// The source sits in the MIDDLE of scene 2: the label must start at "Google", not at the scene start.
const NARRATIONS = [
  'Aaj ek zaroori baat suno.',
  'Security ke liye yeh tip hai. Google ke mutabik 2FA zaroor on karo.', // hinglish-ok: narration sample
  'Isse account safe rehta hai.',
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
  const item = createContentItem(db, { title: 'Tape-label E2E', series: 'ai-in-30', pillar: 'tutorial' });
  const source = packageFromIdea(getIdea('token-basics'), settingsFor(db));
  const scenes = NARRATIONS.map((narration, i) => ({
    ...source.scenes[0], id: `p${i + 1}`,
    role: ['hook', 'context', 'explanation'][i],
    narration, claimIds: [], delivery: undefined,
  }));
  // Use camera+face layout so the approve step does not fail on missing face layout check.
  const version = addVersion(db, item.id,
    { ...source, scenes, claims: [], presenter: { mode: 'camera', assetId: null, focusY: 0.4, layout: 'face' } },
    { createdBy: 'test' },
  );

  const transcriptWords = makeTranscript(NARRATIONS);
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

test('tape-label real path: attributed line mid-scene → suggest → save → approve → renderMoveOverlays overlay', async (t) => {
  assert.ok(registry.getLatest('tape-label') != null, 'tape-label must be registered at startup in src/moves/index.js');

  const { db, item, version, transcriptWords } = makeFixture('tl-real-path');
  const server = makeServer(db);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise((r) => { server.closeAllConnections(); server.close(r); }));
  const id = encodeURIComponent(item.id);

  // 1. suggest
  const suggestRes = await httpReq(server, 'POST', `/api/content/${id}/moves/suggest`, {});
  assert.equal(suggestRes.status, 200, `suggest: ${JSON.stringify(suggestRes.json)}`);
  const suggestions = suggestRes.json.data.suggestions;
  const tapes = suggestions.filter((s) => s.move === 'tape-label');
  assert.equal(tapes.length, 1, `director must propose one tape-label; got: ${suggestions.map((s) => s.move).join(', ')}`);
  assert.equal(tapes[0].params.text, 'Google ke mutabik 2FA zaroor on karo'); // hinglish-ok: verbatim narration
  assert.deepEqual(tapes[0].place, { zone: 'lower', layer: 'above' });

  // 2. save as-is
  const saveRes = await httpReq(server, 'POST', `/api/content/${id}/moves/save`, { versionId: version.id, moves: suggestions });
  assert.equal(saveRes.status, 200, `save: ${JSON.stringify(saveRes.json?.error)}`);

  // 3. approve
  const approveRes = await httpReq(server, 'POST', `/api/content/${id}/moves/approve`, { versionId: version.id });
  assert.equal(approveRes.status, 200, `approve: ${JSON.stringify(approveRes.json?.error)}`);
  assert.equal(approveRes.json.data.status, 'approved');

  // 4. render the overlays from the approved timeline
  const row = db.get('SELECT moves_json FROM move_timelines WHERE version_id = ?', version.id);
  const saved = JSON.parse(row.moves_json).filter((m) => m.move === 'tape-label');
  assert.equal(saved.length, 1, 'the approved timeline must hold the tape-label');
  const spoken = { words: transcriptWords.map((w, i) => ({ ...w, idx: i })) };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tl-real-path-'));
  t.after(() => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} });
  const { overlays, moveQcWarning } = await renderMoveOverlays(db, version.id, dir, null, spoken, {});

  const ov = overlays.find((o) => o.moveId === saved[0].uid);
  assert.ok(ov, `the tape-label must be an overlay; overlays=${JSON.stringify(overlays)} warning=${moveQcWarning}`);
  assert.ok(!moveQcWarning || !moveQcWarning.includes(saved[0].uid), `tape-label must not be dropped: ${moveQcWarning}`);
  assert.ok(ov.y >= 1480 && ov.y + 120 <= 1640, `overlay in the lower zone, got y=${ov.y}`);
  assert.ok(ov.end - ov.start >= 2, 'at least 2 s on screen');
  assert.ok(fs.readdirSync(dir).some((f) => f.endsWith('.png')), 'frames must be written');
});
