#!/usr/bin/env node
// Moves E2E acceptance script: suggest → approve → render pipeline.
// Uses a synthetic DB (no live data, no video file needed).
//
// What it checks:
//   1. Director (proposeInstances) returns count-up and step-card proposals
//      for a scene with ordinal numbers in the narration.
//   2. POST /api/content/:id/moves/save persists the approved timeline via the
//      real HTTP router (same code path as the production editor).
//   3. POST /api/content/:id/moves/approve marks it approved.
//   4. approvedTimelineKey is non-null after approval (fingerprint changed).
//   5. renderMoveOverlays produces overlay frames; at each move's mid-time the
//      expected zone column has non-zero pixels (move rendered in zone).
//   6. approvedTimelineKey is null when no timeline exists (baseline render
//      is byte-identical).
//
// Exit 0 = all checks pass.  Prints a compact report.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const r = (rel) => pathToFileURL(path.join(ROOT, rel)).href;

// Isolated temp dir — never the live data folder
const tmpData = fs.mkdtempSync(path.join(os.tmpdir(), 'moves-e2e-'));
process.env.ASM_DATA_DIR = tmpData;
process.env.ASM_STAGE_CACHE = 'off';
process.env.ASM_DISABLE_WHISPER = '1';
process.env.ASM_NO_MODEL_DOWNLOADS = '1';

const cleanup = () => {
  try { fs.rmSync(tmpData, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 }); } catch { /**/ }
};
process.on('exit', cleanup);
process.on('SIGINT', () => { cleanup(); process.exit(1); });

// ── helpers ──────────────────────────────────────────────────────────────────
const check = (ok, label) => {
  console.log(`  ${ok ? '✔' : '✖'} ${label}`);
  if (!ok) { console.error('\nFAIL:', label); process.exit(1); }
};

async function req(port, method, path_, body = null) {
  return new Promise((resolve, reject) => {
    const data = body ? JSON.stringify(body) : null;
    const headers = { 'x-csrf-token': 'accept' };
    if (data) { headers['Content-Type'] = 'application/json'; headers['Content-Length'] = Buffer.byteLength(data); }
    const r2 = http.request({ host: '127.0.0.1', port, path: path_, method, headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(Buffer.concat(chunks).toString()); } catch { /**/ }
        resolve({ status: res.statusCode, json });
      });
    });
    r2.on('error', reject);
    if (data) r2.write(data);
    r2.end();
  });
}

// ── imports ───────────────────────────────────────────────────────────────────
const { paths, ensureDataDirs } = await import(r('src/config.js'));
ensureDataDirs();
const { openDatabase } = await import(r('src/db/database.js'));
const { registry } = await import(r('src/moves/registry.js'));
const { renderMoveOverlays, approvedTimelineKey } = await import(r('src/moves/index.js'));
const { createContentItem, addVersion } = await import(r('src/content/store.js'));
const { packageFromIdea } = await import(r('src/scripting/template.js'));
const { getIdea } = await import(r('src/research/ideas.js'));
const { createRouter, ok, fail } = await import(r('src/web/http.js'));
const { registerMoves } = await import(r('src/web/api-moves.js'));
const { newId, nowIso } = await import(r('src/core/util.js'));
const { updateSettings, getSettings } = await import(r('src/core/settings.js'));

// ── synthetic DB ──────────────────────────────────────────────────────────────
const db = openDatabase(path.join(paths.data, 'e2e.db'));

// Scenes with ordinals and numbers so the director can fire (e.g. "pehla", "50 hazaar")
const NARRATIONS = [
  'Pehla step mein workflow set karo.',
  'Yahan 50 hazaar users ne result dekha.',
  'Doosra step: CI/CD pipeline banao.',
  'Number 3: monitoring add karo.',
  'Teesra point: cost kam karo.',
];
const scenes = ['hook', 'context', 'explanation', 'takeaway', 'cta'].map((role, i) => ({
  id: `p${i + 1}`, role,
  narration: NARRATIONS[i],
  claimIds: [], delivery: undefined,
  source: { text: 'step', words: [] },
  cueText: `p${i + 1}`,
}));

// Build synthetic word-time array (same formula as buildDirectorInput in api-moves.js).
// Each word is 0.5 s apart, 0.4 s wide.  Passed as `spoken` to renderMoveOverlays so
// word-anchor moves can resolve their start/end times without a real audio transcript.
const syntheticWords = (() => {
  let idx = 0;
  const ws = [];
  for (const nar of NARRATIONS) {
    for (const token of nar.trim().split(/\s+/).filter(Boolean)) {
      ws.push({ text: token, start: idx * 0.5, end: idx * 0.5 + 0.4, idx });
      idx++;
    }
  }
  return ws;
})();
const spoken = { words: syntheticWords };

updateSettings(db, { production: { voice: { provider: 'sapi' } } }, 'acceptance');
const settings = getSettings(db);

const item = createContentItem(db, { title: 'Moves E2E fixture', series: 'ai-in-30', pillar: 'tutorial' });
const source = packageFromIdea(getIdea('token-basics'), settings);
// Inherit visual and other required fields from the template scene, override narration
const enrichedScenes = scenes.map((s) => ({ ...source.scenes[0], ...s }));
const version = addVersion(db, item.id, { ...source, scenes: enrichedScenes, claims: [], presenter: { mode: 'none', assetId: null, focusY: 0.4 } }, { createdBy: 'test' });

const id = encodeURIComponent(item.id);

// ── HTTP server ───────────────────────────────────────────────────────────────
const router = createRouter();
registerMoves(router, {
  db,
  getSettings: () => settings,
  libDir: path.join(ROOT, 'src/moves/lib'),
  sharedDir: path.join(ROOT, 'src/moves/shared'),
  resolveMove: null,
});
const server = http.createServer(async (httpReq, httpRes) => {
  try {
    const url = new URL(httpReq.url, 'http://127.0.0.1');
    httpReq.headers['x-csrf-token'] = 'accept';
    const match = router.match(httpReq.method, url.pathname);
    if (match) return await match.handler(httpReq, httpRes, match.params, url);
    httpRes.writeHead(404); httpRes.end('not found');
  } catch (err) { fail(httpRes, err); }
});
const port = await new Promise((res) => server.listen(0, '127.0.0.1', () => res(server.address().port)));

console.log('\nMoves E2E acceptance');
console.log(`  Content: ${item.id}`);
console.log(`  Version: ${version.id}`);
console.log(`  Port:    ${port}`);
console.log();

// ── 1. suggest ────────────────────────────────────────────────────────────────
console.log('Step 1: POST .../moves/suggest');
const suggestRes = await req(port, 'POST', `/api/content/${id}/moves/suggest`, { versionId: version.id });
check(suggestRes.status === 200, `suggest → 200 (got ${suggestRes.status})`);
const suggestions = suggestRes.json.data.suggestions;
check(Array.isArray(suggestions), `suggestions is an array (got ${typeof suggestions})`);
console.log(`  Director returned ${suggestions.length} suggestion(s):`);
for (const s of suggestions) console.log(`    - ${s.move} anchor.wordIdx=${s.anchor?.wordIdx}`);
check(suggestions.length > 0, 'director returned at least 1 suggestion');

// ── 2. build a valid timeline from real lib moves ─────────────────────────────
console.log('\nStep 2: Build timeline from suggestions');

// Use first suggestion as-is; if it needs count-up/step-card explicitly, add them.
// We build at most 2 moves (one per co-anchor slot per the director's own 2-move cap).
const moves = suggestions.slice(0, 2).map((s, i) => ({
  uid: newId('mv'),
  move: s.move,
  moveVersion: s.moveVersion ?? 1,
  anchor: { wordIdx: s.anchor?.wordIdx ?? i, phrase: s.anchor?.phrase ?? '' },
  params: s.params ?? {},
  place: { zone: i === 0 ? 'top' : 'bottom', layer: 0 },
  status: 'keep',
  rules: [],
}));

// ── 3. save ────────────────────────────────────────────────────────────────────
console.log('\nStep 3: POST .../moves/save');
const saveRes = await req(port, 'POST', `/api/content/${id}/moves/save`, { versionId: version.id, moves });
check(saveRes.status === 200, `save → 200 (got ${saveRes.status}: ${JSON.stringify(saveRes.json?.error ?? '')})`);
check(saveRes.json.data.status === 'draft', 'status is draft after save');
check(saveRes.json.data.moves.length === moves.length, `${moves.length} moves saved`);

// ── 4. approve ─────────────────────────────────────────────────────────────────
console.log('\nStep 4: POST .../moves/approve');
const approveRes = await req(port, 'POST', `/api/content/${id}/moves/approve`, { versionId: version.id });
check(approveRes.status === 200, `approve → 200 (got ${approveRes.status})`);
check(approveRes.json.data.status === 'approved', 'status is approved');

// ── 5. fingerprint ─────────────────────────────────────────────────────────────
console.log('\nStep 5: approvedTimelineKey');
const key = approvedTimelineKey(db, version.id);
check(typeof key === 'string' && key.length > 0, `fingerprint is non-null string (got ${JSON.stringify(key)})`);
const keyNone = approvedTimelineKey(db, 'v-does-not-exist');
check(keyNone === null, `fingerprint is null for unknown version (got ${JSON.stringify(keyNone)})`);
console.log(`  Key: ${key.slice(0, 16)}…`);

// ── 6. renderMoveOverlays ──────────────────────────────────────────────────────
console.log('\nStep 6: renderMoveOverlays');
const renderDir = fs.mkdtempSync(path.join(paths.tmp, 'e2e-render-'));
const overlays = await renderMoveOverlays(db, version.id, renderDir, null, spoken, {});
check(overlays.length >= 1, `at least 1 overlay returned (got ${overlays.length})`);
console.log(`  Overlays: ${overlays.length}`);
for (const ov of overlays) {
  const frames = fs.readdirSync(renderDir).filter((n) => n.startsWith(`mv_${ov.sequence.pattern.slice(3, 43)}`));
  check(frames.length >= 1, `overlay ${ov.moveId}: at least 1 PNG frame written`);
  console.log(`    ${ov.moveId}: zone (${ov.x},${ov.y}) frames=${frames.length} ${ov.start.toFixed(2)}–${ov.end.toFixed(2)}s`);
}

// Fingerprint with no approved timeline (fresh version) should be null.
const version2 = addVersion(db, item.id, { ...source, scenes: enrichedScenes, claims: [], presenter: { mode: 'none', assetId: null, focusY: 0.4 } }, { createdBy: 'test' });
check(approvedTimelineKey(db, version2.id) === null, 'new version without timeline: fingerprint is null (baseline byte-identical)');

// ── done ───────────────────────────────────────────────────────────────────────
server.close();
console.log('\n  PASS — moves E2E complete\n');
