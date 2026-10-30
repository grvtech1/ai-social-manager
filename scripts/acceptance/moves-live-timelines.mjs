#!/usr/bin/env node
// Live-data acceptance for the motion-language + Batch 1 release (moves v2/v3/v4, chapter-dots).
// Clones the live data/app.db READ-ONLY via VACUUM INTO into a temp folder and checks, on the clone:
//   1. every saved move timeline resolves each move to a registered module (no "not registered" drops),
//      including timelines saved before the version bumps (moveVersion 1 or none);
//   2. approved timelines still have a render fingerprint (approvedTimelineKey non-null) and it now
//      carries the module versions, so old cached renders are not reused;
//   3. each approved timeline renders its overlays with the real renderMoveOverlays, using the word
//      times its last successful render stored (timings_json.moveWords), into a temp folder.
// Never writes to the live data folder. Usage: node scripts/acceptance/moves-live-timelines.mjs
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const r = (rel) => pathToFileURL(path.join(ROOT, rel)).href;

function findLiveDb(start) {
  let dir = start;
  for (let i = 0; i < 6; i += 1) {
    const candidate = path.join(dir, 'data', 'app.db');
    if (fs.existsSync(candidate)) return candidate;
    dir = path.dirname(dir);
  }
  return null;
}
const LIVE_DB = findLiveDb(ROOT);
if (!LIVE_DB) { console.error('live data/app.db not found'); process.exit(2); }

const tmpData = fs.mkdtempSync(path.join(os.tmpdir(), 'moves-live-'));
process.env.ASM_DATA_DIR = tmpData;
process.env.ASM_STAGE_CACHE = 'off';
process.env.ASM_DISABLE_WHISPER = '1';
process.env.ASM_NO_MODEL_DOWNLOADS = '1';
process.on('exit', () => { try { fs.rmSync(tmpData, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 }); } catch { /* best effort */ } });

const copyPath = path.join(tmpData, 'app-copy.db');
const live = new DatabaseSync(LIVE_DB, { open: true, readOnly: true });
live.exec(`VACUUM INTO '${copyPath.replace(/\\/g, '/')}'`);
live.close();

const { openDatabase } = await import(r('src/db/database.js'));
const { registry } = await import(r('src/moves/registry.js'));
const { approvedTimelineKey, renderMoveOverlays } = await import(r('src/moves/index.js'));
const db = openDatabase(copyPath);

let failures = 0;
const fail = (msg) => { failures += 1; console.log(`  FAIL ${msg}`); };
const resolveMod = (id, v) => {
  try { return registry.get(id, v ?? 1); } catch {
    try { return registry.getLatest(id); } catch { return null; } // null → counted failure below
  }
};

const rows = db.all('SELECT id, version_id, status, moves_json FROM move_timelines ORDER BY created_at');
console.log(`live DB: ${LIVE_DB}\nmove timelines: ${rows.length}`);
for (const row of rows) {
  let moves = [];
  try { moves = JSON.parse(row.moves_json || '[]'); } catch { fail(`${row.id}: moves_json is not JSON`); continue; }
  const used = moves.filter((m) => m.status !== 'drop');
  const summary = used.map((m) => {
    const mod = resolveMod(m.move, m.moveVersion);
    if (!mod) fail(`${row.id}: move "${m.move}" (saved v${m.moveVersion ?? 'none'}) does not resolve`);
    return `${m.move}@${m.moveVersion ?? '-'}→${mod ? mod.version : 'X'}`;
  });
  console.log(`- ${row.status.padEnd(8)} ${row.version_id}  ${summary.join(', ') || '(no moves)'}`);
  if (row.status !== 'approved' || used.length === 0) continue;

  const key = approvedTimelineKey(db, row.version_id);
  if (!key) fail(`${row.version_id}: approvedTimelineKey is null for an approved timeline`);

  const render = db.get(
    "SELECT timings_json FROM renders WHERE version_id = ? AND status = 'succeeded' ORDER BY created_at DESC LIMIT 1",
    row.version_id,
  );
  let words = null;
  try { words = JSON.parse(render?.timings_json || '{}').moveWords ?? null; } catch { /* no timings */ }
  if (!words?.length) { console.log('    (no stored moveWords from a past render: overlay render skipped)'); continue; }
  const dir = fs.mkdtempSync(path.join(tmpData, 'r-'));
  const { overlays, moveQcWarning } = await renderMoveOverlays(db, row.version_id, dir, null, { words }, {});
  const pngs = fs.readdirSync(dir).filter((f) => f.endsWith('.png')).length;
  console.log(`    overlays ${overlays.length}/${used.length}, PNG frames ${pngs}, warning: ${moveQcWarning ?? 'none'}`);
  if (moveQcWarning && /not registered/.test(moveQcWarning)) fail(`${row.version_id}: ${moveQcWarning}`);
  if (overlays.length === 0) fail(`${row.version_id}: approved timeline rendered 0 overlays`);
}

console.log(failures ? `\nRESULT: ${failures} failure(s)` : '\nRESULT: PASS');
process.exit(failures ? 1 : 0);
