// Hook pick live-DB acceptance check (feat/hook-writer).
//
// Copies the live app.db with VACUUM INTO a temp file (the real data is never opened for writing), then runs
// pickPassingHook on every AI-written script version: how many recommended hooks warn in the hook checks, how many
// would switch to a sibling that passes, and whether every switch keeps scene 1 opening with the filed hook.
//
// Run by hand — NOT part of the automated test suite:
//   node scripts/acceptance/hook-pick-live.mjs                     every AI-written script
//   node scripts/acceptance/hook-pick-live.mjs --since=2026-11-04  only scripts written after a date (new prompt)
//
// Exits 0 when every switch is sound, 1 on a bad switch or an error, 2 when there is nothing to test.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { pickPassingHook } from '../../src/scripting/hooks.js';
import { hookCheck, hookLengthCheck, hookOpenerStyleCheck } from '../../src/qc/hook.js';

const __dir = path.dirname(fileURLToPath(import.meta.url));
// Support running from the main app OR from a worktree inside it: walk up to data/app.db.
function findLiveDb(start) {
  let dir = start;
  for (let i = 0; i < 6; i++) {
    const candidate = path.join(dir, 'data', 'app.db');
    if (fs.existsSync(candidate)) return candidate;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}
const LIVE_DB = process.env.ASM_DATA_DIR ? path.join(process.env.ASM_DATA_DIR, 'app.db') : findLiveDb(path.resolve(__dir, '..', '..'));
if (!LIVE_DB || !fs.existsSync(LIVE_DB)) {
  console.error(`Live DB not found (tried ${LIVE_DB}). Run from the app directory or set ASM_DATA_DIR.`);
  process.exit(2);
}

const tmp = path.join(os.tmpdir(), `hook-pick-${Date.now()}.db`);
const live = new DatabaseSync(LIVE_DB, { readOnly: true });
live.exec(`VACUUM INTO '${tmp.replace(/'/g, "''")}'`);
live.close();
const db = new DatabaseSync(tmp, { readOnly: true });

const passes = (pkg) => [hookLengthCheck(pkg), hookCheck(pkg), hookOpenerStyleCheck(pkg)].every((c) => c.status === 'pass');
let exit = 0;
try {
  // --since=YYYY-MM-DD: only scripts written after the new prompt went live (to measure whether the writer follows it).
  const since = process.argv.find((a) => a.startsWith('--since='))?.slice(8) ?? '0000';
  if (!/^\d{4}(-\d{2}-\d{2})?$/.test(since)) throw new Error(`--since needs YYYY-MM-DD, got "${since}"`);
  const rows = db.prepare("SELECT content_id, version_no, created_by, package_json FROM content_versions WHERE created_by LIKE 'ai:%' AND created_at >= ? ORDER BY created_at").all(since);
  if (!rows.length) { console.log('No AI-written script versions in the DB.'); exit = 2; }
  const counts = { scripts: rows.length, alreadyPass: 0, warned: 0, switched: 0, noPassingSibling: 0, sceneNotHook: 0, bad: 0 };
  const examples = [];
  const warnedBy = {};
  for (const row of rows) {
    const pkg = JSON.parse(row.package_json);
    if (!pkg?.hooks?.length || !pkg.scenes?.length) continue;
    const opens = String(pkg.scenes[0].narration ?? '').trim().startsWith(String(pkg.hooks[pkg.recommendedHook]?.text ?? '').trim());
    if (passes(pkg)) { counts.alreadyPass++; continue; }
    counts.warned++;
    // Which checks the three hook options break (what the new prompt rules have to fix).
    pkg.hooks.forEach((h, i) => {
      const option = { ...pkg, recommendedHook: i, scenes: [{ ...pkg.scenes[0], narration: `${h.text} ${String(pkg.scenes[0].narration ?? '').trim().slice(String(pkg.hooks[pkg.recommendedHook].text).trim().length)}` }, ...pkg.scenes.slice(1)] };
      for (const c of [hookLengthCheck(option), hookCheck(option), hookOpenerStyleCheck(option)]) {
        if (c.status === 'pass') continue;
        for (const why of String(c.detail).split(';').map((s) => s.trim().replace(/\s*\(.*$/, '').slice(0, 60)).filter(Boolean)) {
          const key = `${c.id}: ${c.id === 'hook.length' ? 'over 8 words' : why}`;
          warnedBy[key] = (warnedBy[key] ?? 0) + 1;
        }
      }
    });
    if (!opens) { counts.sceneNotHook++; continue; }
    const { data, swap } = pickPassingHook(pkg, { experiment: pkg.experiment ?? null });
    if (!swap) { counts.noPassingSibling++; continue; }
    counts.switched++;
    const sound = data.scenes[0].narration.trim().startsWith(data.hooks[data.recommendedHook].text.trim()) && passes(data) && pkg.recommendedHook !== data.recommendedHook;
    if (!sound) { counts.bad++; exit = 1; }
    if (examples.length < 6 || !sound) examples.push({ id: `${row.content_id} v${row.version_no}`, sound, from: pkg.hooks[swap.from].text, to: data.hooks[swap.to].text, warned: swap.warned.join(', '), scene1: data.scenes[0].narration.slice(0, 110) });
  }
  console.log(JSON.stringify(counts, null, 1));
  console.log('\nWhy the hook options of the warned scripts warn (all 3 options each):');
  for (const [k, n] of Object.entries(warnedBy).sort((a, b) => b[1] - a[1])) console.log(`  ${String(n).padStart(3)}  ${k}`);
  for (const e of examples) console.log(`\n${e.sound ? 'OK ' : 'BAD'} ${e.id} (warned: ${e.warned})\n  from: ${e.from}\n  to:   ${e.to}\n  scene 1 now: ${e.scene1}`);
} catch (err) {
  console.error(err);
  exit = 1;
} finally {
  db.close();
  fs.rmSync(tmp, { force: true });
}
process.exit(exit);
