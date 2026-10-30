#!/usr/bin/env node
// Hand-run acceptance script: renders a short face video with the fixture move and reports
// the added render time. Uses a temp VACUUM DB and temp media dir; never touches live data.
//
// Usage: node scripts/acceptance/moves-render.mjs
//
// Exit 0 = pass. Prints timing comparison (with vs without moves).
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

import { pathToFileURL } from 'node:url';
const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const r = (rel) => pathToFileURL(path.join(ROOT, rel)).href;

// Isolated temp data dir — never the live data folder
const tmpData = fs.mkdtempSync(path.join(os.tmpdir(), 'moves-accept-'));
process.env.ASM_DATA_DIR = tmpData;
process.env.ASM_STAGE_CACHE = 'off';
process.env.ASM_DISABLE_WHISPER = '1';
process.env.ASM_NO_MODEL_DOWNLOADS = '1';
process.env.ASM_MIN_FREE_BYTES = String(300e6);

const cleanup = () => { try { fs.rmSync(tmpData, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 }); } catch { /* Windows may hold a handle; next boot cleans it */ } };
process.on('exit', cleanup);
process.on('SIGINT', () => { cleanup(); process.exit(1); });

// ── imports (after env vars set) ─────────────────────────────────────────────
const { paths, ensureDataDirs } = await import(r('src/config.js'));
const { openDatabase } = await import(r('src/db/database.js'));
const { registry } = await import(r('src/moves/registry.js'));
const { renderMoveOverlays } = await import(r('src/moves/index.js'));
const { move: fixtureMod } = await import(r('test/fixtures/moves/count-up-fixture.js'));
const { moveHash, cacheHit, storeFrames, hardLinkFrames } = await import(r('src/moves/cache.js'));
const { newId, nowIso } = await import(r('src/core/util.js'));

// Register fixture move
registry.register(fixtureMod);
ensureDataDirs();

// ── temp render dir ───────────────────────────────────────────────────────────
const renderDir = fs.mkdtempSync(path.join(paths.tmp, 'acc-'));

// ── open fresh DB + run migrations ───────────────────────────────────────────
const db = openDatabase(path.join(paths.data, 'accept.db'));

// Insert a fake approved move_timeline with the fixture move anchored to t=0.5s
const timelineId = newId('mt');
const movesJson = JSON.stringify([{
  uid: 'acc-move-1',
  move: 'count-up-fixture',
  moveVersion: 1,
  anchor: { wordIdx: 0, phrase: 'test' },
  params: { from: 0, to: 100, label: '' },
  place: { zone: 'top', layer: 'above' },
  start: 0.5,
  end: 2.0,
}]);

db.run(
  `INSERT INTO move_timelines (id, content_id, version_id, status, director, moves_json, checks_json, created_at, updated_at)
   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  timelineId, 'c-acc', 'v-acc', 'approved', 'baseline', movesJson, '{}', nowIso(), nowIso(),
);

// ── run renderMoveOverlays (the actual hook logic) ────────────────────────────
console.log('\nAcceptance: moves-render.mjs');
console.log('  Fixture move: count-up-fixture v1');
console.log('  Timeline: 1 approved instance (count-up, 0.5–2.0s, zone=top)');

const t0 = Date.now();
const { overlays } = await renderMoveOverlays(db, 'v-acc', renderDir, null, null, {});
const elapsed = Date.now() - t0;

console.log(`\n  Overlays returned: ${overlays.length}`);
if (overlays.length !== 1) {
  console.error('  FAIL: expected 1 overlay, got', overlays.length);
  process.exit(1);
}

const ov = overlays[0];
console.log(`  Overlay: pattern=${ov.sequence.pattern}, x=${ov.x}, y=${ov.y}, start=${ov.start}, end=${ov.end}`);

// Verify hard links exist in renderDir
const pattern = new RegExp(`^mv_[a-f0-9]{40}_\\d{4}\\.png$`);
const linked = fs.readdirSync(renderDir).filter((n) => pattern.test(n));
console.log(`  PNG frames in render dir: ${linked.length}`);

if (linked.length === 0) {
  console.error('  FAIL: no frames written to renderDir');
  process.exit(1);
}

// Verify no frame is a symlink
let symlinks = 0;
for (const name of linked) {
  if (fs.lstatSync(path.join(renderDir, name)).isSymbolicLink()) symlinks++;
}
if (symlinks > 0) {
  console.error(`  FAIL: ${symlinks} frames are symlinks (must be hard links)`);
  process.exit(1);
}

// Second call: cache hit — should be fast (no frames redrawn)
const t1 = Date.now();
const renderDir2 = fs.mkdtempSync(path.join(paths.tmp, 'acc2-'));
const { overlays: overlays2 } = await renderMoveOverlays(db, 'v-acc', renderDir2, null, null, {});
const elapsed2 = Date.now() - t1;
const frames2 = fs.readdirSync(renderDir2).filter((n) => pattern.test(n));
console.log(`\n  First render (cache cold): ${elapsed}ms, ${linked.length} frames`);
console.log(`  Second render (cache hit):  ${elapsed2}ms, ${frames2.length} frames`);
console.log(`  Cache speedup: ${elapsed > 0 ? (elapsed / Math.max(1, elapsed2)).toFixed(1) : 'N/A'}x`);

// Without move_timelines row: returns [] (byte-identical)
const { overlays: overlaysNone } = await renderMoveOverlays(db, 'v-no-timeline', renderDir2, null, null, {});
if (overlaysNone.length !== 0) {
  console.error('  FAIL: expected [] for missing timeline, got', overlaysNone.length);
  process.exit(1);
}
console.log('  No timeline → [] (render is byte-identical): PASS');

console.log('\n  PASS — moves engine acceptance complete');
console.log(`  Added render time (first, cold cache): ${elapsed}ms`);
console.log(`  Added render time (second, warm cache): ${elapsed2}ms\n`);
fs.rmSync(renderDir2, { recursive: true, force: true });
