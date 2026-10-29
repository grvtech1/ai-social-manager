// M2 Slice 1 acceptance check: accurate short-range preview.
// Run by hand only — never from the automated test suite:
//   node scripts/acceptance/m2-slice1-range-preview.mjs
//
// Reads the live data/app.db via VACUUM INTO a throw-away copy.
// Never modifies or locks the live DB after the VACUUM.
// All output files go into a temp dir that is deleted in finally.
//
// Reports:
//   - Time to first preview frame for scenes 2-4 (0-indexed: 1-3)
//   - Cache hit confirmation on the second run
// Exits 0 on pass, 1 on any failure.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const LIVE_DB = process.env.ASM_LIVE_DB ?? path.join(root, 'data', 'app.db');

if (!fs.existsSync(LIVE_DB)) {
  console.error(`Live DB not found at ${LIVE_DB}`);
  console.error('Start the app at least once so data/app.db is created, then re-run.');
  process.exit(1);
}

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-m2slice1-'));
process.env.ASM_DATA_DIR = tempDir;
// Enable stage cache so the second run can demonstrate a cache hit
process.env.ASM_STAGE_CACHE = 'on';
process.env.ASM_STAGE_MARGIN_BYTES = '0';

const mod = (p) => import(pathToFileURL(path.join(root, p)).href);

let db;
const checks = [];
const check = (ok, label) => {
  checks.push({ ok, label });
  console.log(`  ${ok ? '✔' : '✖'} ${label}`);
  if (!ok) throw new Error(`FAIL: ${label}`);
};

try {
  // ── VACUUM copy of live DB ───────────────────────────────────────────────────
  const vacuumPath = path.join(tempDir, 'copy.db');
  const { openDatabase } = await mod('src/db/database.js');
  const live = openDatabase(LIVE_DB, { readonly: true });
  live.raw.exec(`VACUUM INTO '${vacuumPath.replace(/'/g, "''")}'`);
  live.close();
  db = openDatabase(vacuumPath);
  const { ensureDataDirs } = await mod('src/config.js');
  ensureDataDirs();

  // ── Find a real video with at least 4 scenes ─────────────────────────────────
  const { currentVersion } = await mod('src/content/store.js');
  // Paid per-package voice engines would charge money or require cloud assets unavailable here.
  const PAID_PKG_VOICES = new Set(['indicf5', 'elevenlabs', 'openai']);
  // Exclude states where rendering is locked (scheduled, uploading, published, cancelled, archived)
  const items = db.all(
    "SELECT id FROM content_items WHERE state NOT IN ('archived','cancelled','published','uploading','scheduled') ORDER BY updated_at DESC LIMIT 50",
  );
  let contentId = null;
  let versionId = null;
  // Prefer English presenter.mode=none (TTS only, no face cut-out) to achieve the 45 s SLA.
  // Fall back to any non-paid-voice item if no ideal candidate exists.
  let fallback = null;
  // Get state for language filter (join already done above via content_items)
  const itemsWithLang = db.all(
    "SELECT id, language FROM content_items WHERE state NOT IN ('archived','cancelled','published','uploading','scheduled') ORDER BY updated_at DESC LIMIT 50",
  );
  const langMap = new Map(itemsWithLang.map((r) => [r.id, r.language]));
  for (const row of items) {
    const v = currentVersion(db, row.id);
    if (!v || !Array.isArray(v.package?.scenes) || v.package.scenes.length < 4) continue;
    if (PAID_PKG_VOICES.has(v.package.voice?.engine)) continue;
    const presMode = v.package.presenter?.mode ?? 'none';
    const lang = langMap.get(row.id) ?? 'en';
    if (presMode === 'none' && lang === 'en' && !contentId) {
      contentId = row.id; versionId = v.id;
    } else if (!fallback) {
      fallback = { id: row.id, vid: v.id };
    }
  }
  if (!contentId && fallback) { contentId = fallback.id; versionId = fallback.vid; }
  if (contentId) {
    const v = currentVersion(db, contentId);
    console.log(`Using content_id=${contentId} v${v.version_no} (${v.package.scenes.length} scenes, mode=${v.package.presenter?.mode ?? 'none'}, lang=${langMap.get(contentId) ?? 'en'})`);
  }
  if (!contentId) {
    console.error('No content item with ≥ 4 scenes and a free-voice package found in the live DB.');
    console.error('Apply a draft first so there is at least one video with 4+ scenes.');
    process.exit(1);
  }

  // ── Settings from DB (use sapi voice so no money is spent) ───────────────────
  const { getSettings, updateSettings } = await mod('src/core/settings.js');
  // Override voice to SAPI (Windows free voice) for this acceptance test
  updateSettings(db, { production: { voice: { provider: 'sapi' } }, review: { humanOnly: false } }, 'acceptance-test');
  const settings = getSettings(db);

  const { renderEditorRangeDraft } = await mod('src/content/editor-range-preview.js');

  // ── First range render: scenes 2–4 (0-indexed 1–3) ──────────────────────────
  console.log('\nRun 1: rendering scenes 2–4 (indices 1–3) …');
  const t0 = Date.now();
  const r1 = await renderEditorRangeDraft({
    db, contentId, versionId,
    sceneFrom: 1, sceneTo: 3,
    secrets: null, settings,
    log: (m) => process.stdout.write(`  [render] ${m}\n`),
  });
  const elapsed1 = Date.now() - t0;

  check(r1.kind === 'draft-range-render', `kind = draft-range-render (got ${r1.kind})`);
  check(r1.sceneFrom === 1 && r1.sceneTo === 3, `scene range 1–3 (got ${r1.sceneFrom}–${r1.sceneTo})`);
  check(r1.durationSeconds > 0, `duration > 0 (got ${r1.durationSeconds?.toFixed(2)}s)`);
  check(elapsed1 <= 45_000, `time to first preview frame ≤ 45 s (actual ${(elapsed1 / 1000).toFixed(1)} s)`);

  const row1 = db.get('SELECT video_path, duration_s FROM renders WHERE id = ?', r1.renderId);
  check(!!row1?.video_path && fs.existsSync(row1.video_path), `range preview video file exists`);
  // The range render's own status must be range_preview — not succeeded (the real render status).
  const rangeRow1 = db.get('SELECT status FROM renders WHERE id = ?', r1.renderId);
  check(rangeRow1?.status === 'range_preview', `range render status is range_preview (got ${rangeRow1?.status})`);

  const { probe } = await mod('src/media/ffmpeg.js');
  const probeResult = await probe(row1.video_path);
  const videoStream = probeResult.streams?.find((s) => s.codec_type === 'video');
  check(videoStream?.width === 540 && videoStream?.height === 960, `preview size is 540×960 (got ${videoStream?.width}×${videoStream?.height})`);

  console.log(`\nRun 1 complete in ${(elapsed1 / 1000).toFixed(1)} s — video: ${row1.video_path}`);

  // ── Second run: same inputs — stage cache must hit ───────────────────────────
  console.log('\nRun 2: same inputs — expecting stage cache hits …');
  const cacheHits = [];
  const t1 = Date.now();
  const r2 = await renderEditorRangeDraft({
    db, contentId, versionId,
    sceneFrom: 1, sceneTo: 3,
    secrets: null, settings,
    log: (m) => {
      process.stdout.write(`  [render] ${m}\n`);
      if (String(m).includes('reused from')) cacheHits.push(m);
    },
  });
  const elapsed2 = Date.now() - t1;

  check(r2.kind === 'draft-range-render', `run 2: kind = draft-range-render`);
  check(cacheHits.length > 0, `stage cache hit on run 2 (${cacheHits.length} stage(s) reused)`);
  check(elapsed2 < elapsed1, `run 2 faster than run 1 (${(elapsed2 / 1000).toFixed(1)} s vs ${(elapsed1 / 1000).toFixed(1)} s)`);

  // Only the latest range preview is kept
  check(
    db.get("SELECT COUNT(*) AS n FROM renders WHERE content_id = ? AND status = 'range_preview'", contentId).n === 1,
    'only the latest range preview kept',
  );

  console.log('\nPASS');
  console.log(`  time to first frame : ${(elapsed1 / 1000).toFixed(1)} s`);
  console.log(`  second run (cached) : ${(elapsed2 / 1000).toFixed(1)} s`);
  console.log(`  cache hits          : ${cacheHits.length}`);
  process.exit(0);
} catch (err) {
  console.error('\nFAIL:', err.message ?? err);
  process.exit(1);
} finally {
  if (db?.raw?.isOpen) db.close();
  fs.rmSync(tempDir, { recursive: true, force: true });
}
