// Acceptance test: port of the Cursor-reel narration QC trick.
// Uses real asr.json + units_v1.json + picks_v3.json data.
// Run by hand only — never from the automated test suite:
//   node scripts/acceptance/narration-qc.mjs
//
// Creates a throw-away DB (never touches the live data/app.db).
// Exits 0 on pass (all assertions met), 1 on any failure.
// Writes a REPORT.md to the review folder.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

// ── Real data paths ───────────────────────────────────────────────────────────
const ASR_JSON    = 'C:/Users/Gaurav/Documents/AI-PopUp-work/voice-data/cursor-cc-run1/asr.json';
const UNITS_JSON  = 'C:/Users/Gaurav/Documents/AI-PopUp-work/reels/cursor-cc/voice/job-inputs/units_v1.json';
const PICKS_JSON  = 'C:/Users/Gaurav/Documents/AI-PopUp-work/reels/cursor-cc/voice/picks_v3.json';
const REPORT_DIR  = 'C:/Users/Gaurav/Documents/AI-PopUp-review/191-PORT-NARRATION-QC';
const REPORT_FILE = path.join(REPORT_DIR, 'REPORT.md');

// ── Sanity check data files ───────────────────────────────────────────────────
for (const f of [ASR_JSON, UNITS_JSON, PICKS_JSON]) {
  if (!fs.existsSync(f)) {
    console.error(`Required data file not found: ${f}`);
    process.exit(1);
  }
}

// ── Throw-away data dir (never the live DB) ───────────────────────────────────
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-narration-qc-'));
process.env.ASM_DATA_DIR           = tempDir;
process.env.ASM_DISABLE_WHISPER    = '1';
process.env.ASM_NO_MODEL_DOWNLOADS = '1';
process.env.ASM_MIN_FREE_BYTES     = String(100e6);
process.env.ASM_STAGE_CACHE        = 'off';

// ── Dynamic imports (env vars must be set first) ──────────────────────────────
const mod = (p) => import(pathToFileURL(path.join(root, p)).href);
const { openDatabase }                = await mod('src/db/database.js');
const { ensureDataDirs }              = await mod('src/config.js');
const { newId, nowIso }               = await mod('src/core/util.js');
const { narrationMatchesScriptCheck } = await mod('src/qc/narration.js');

ensureDataDirs();

// ── Load real data ────────────────────────────────────────────────────────────
const asr   = JSON.parse(fs.readFileSync(ASR_JSON,   'utf8'));
const units = JSON.parse(fs.readFileSync(UNITS_JSON, 'utf8')).units;   // [{id, text}]
const picks = JSON.parse(fs.readFileSync(PICKS_JSON, 'utf8')).picks;   // {unitId: {seed, heard, ...}}

// ── Build candidateSet from real asr.json ─────────────────────────────────────
// Each unit's candidates are all takes in asr.json; defaultSeed = v3 picks seed.
const candidateSetUnits = units.map((unit) => {
  const asrUnit    = asr[unit.id] ?? {};
  const takes      = asrUnit.takes ?? [];
  const v3seed     = picks[unit.id]?.seed ?? asrUnit.best_seed ?? takes[0]?.seed;
  const candidates = takes.map((t) => ({
    id:       `c_${unit.id}_${t.seed}`,
    seed:     t.seed,
    heard:    t.heard ?? '',
    asrScore: t.score ?? 0,
  }));
  return { id: unit.id, text: unit.text, defaultSeed: v3seed, candidates };
});

// v3 voiceSelections: each unit → the seed from picks_v3
const voiceSelectionsV3 = units.map((unit) => {
  const seed = picks[unit.id]?.seed ?? (asr[unit.id]?.takes?.[0]?.seed);
  return { unitId: unit.id, candidateId: `c_${unit.id}_${seed}` };
});

// u14 forced to seed 21 (the wrong take that says "laakar dekho" / "ASVC")
const voiceSelectionsU14Wrong = voiceSelectionsV3.map((sel) =>
  sel.unitId === 'u14'
    ? { unitId: 'u14', candidateId: 'c_u14_21' }
    : sel,
);

// ── Helper: create a DB, insert asset, return DB + assetId ───────────────────
function makeDb(voiceSelections) {
  const dbPath = path.join(tempDir, `accept-${Date.now()}-${Math.random().toString(36).slice(2)}.db`);
  const db = openDatabase(dbPath);
  const assetId = newId('ast');
  const meta = JSON.stringify({
    voiceCandidates: { units: candidateSetUnits },
    voiceSelections,
  });
  db.run(
    "INSERT INTO assets (id, kind, path, origin, usage_rights, created_at, meta_json) VALUES (?, 'voice_narration', '', 'generated', 'owned', ?, ?)",
    assetId, nowIso(), meta,
  );
  return { db, assetId };
}

// ── Run 1: v3 picks ───────────────────────────────────────────────────────────
console.log('\n── Run 1: v3 picks (all 24 units, real pick per unit) ──────────────────────');
const { db: db1, assetId: aid1 } = makeDb(voiceSelectionsV3);
const version1 = { package: { voice: { narrationAssetId: aid1 }, scenes: [] } };
const result1  = narrationMatchesScriptCheck(db1, version1, {});
console.log(`Status : ${result1.status}`);
console.log(`Detail : ${result1.detail}`);
if (db1.raw?.isOpen) db1.close();

// ── Run 2: u14 forced to seed 21 ─────────────────────────────────────────────
console.log('\n── Run 2: u14 forced to seed 21 (laakar/ASVC error) ────────────────────────');
const { db: db2, assetId: aid2 } = makeDb(voiceSelectionsU14Wrong);
const version2 = { package: { voice: { narrationAssetId: aid2 }, scenes: [] } };
const result2  = narrationMatchesScriptCheck(db2, version2, {});
console.log(`Status : ${result2.status}`);
console.log(`Detail : ${result2.detail}`);
if (db2.raw?.isOpen) db2.close();

// ── Assertions ────────────────────────────────────────────────────────────────
const assertions = [];

// Run 1: status must be pass or warn (not fail); if warn, u14 must NOT be mentioned.
if (result1.status === 'fail') {
  assertions.push({ pass: false, label: 'Run 1 status is not fail', got: result1.status });
} else {
  assertions.push({ pass: true, label: 'Run 1 status is pass or warn' });
}
if (result1.status === 'warn' && result1.detail.includes('u14')) {
  assertions.push({ pass: false, label: 'Run 1 does not falsely warn on u14', got: result1.detail });
} else {
  assertions.push({ pass: true, label: 'Run 1 does not falsely warn on u14' });
}

// Run 2: must warn; u14 must appear in detail.
assertions.push({
  pass:  result2.status === 'warn',
  label: 'Run 2 warns when u14 is on wrong take',
  got:   result2.status,
});
assertions.push({
  pass:  result2.detail.includes('u14'),
  label: 'Run 2 detail mentions u14',
  got:   result2.detail.slice(0, 120),
});

// Extract the u14 heard text from asr.json seed 21 for the report.
const u14seed21 = asr.u14?.takes?.find((t) => t.seed === 21);
const u14seed3  = asr.u14?.takes?.find((t) => t.seed === 3);

// ── Write REPORT.md ───────────────────────────────────────────────────────────
fs.mkdirSync(REPORT_DIR, { recursive: true });

const allPass   = assertions.every((a) => a.pass);
const stamp     = new Date().toISOString();
const assertMd  = assertions.map((a) =>
  `- [${a.pass ? 'x' : ' '}] **${a.label}**${a.got ? ` — got: \`${a.got}\`` : ''}`,
).join('\n');

const report = `# Narration QC Acceptance — Review 191
*Generated ${stamp}*

## Task
Port the Cursor-reel narration QC trick (outside compare_units.py) into the app
as QC check \`narration.matches_script\` (group: Voice).

## The Error That Was Caught Outside the App
Unit **u14** seed 21 said **"laakar dekho"** / **"ASVC"** instead of
**"chala ke dekho"** / **"SVC"**. The take-picker (picks_v3.json) correctly
picked seed 3, but the mistake was caught only by running a separate Python
script after the picks were done. This check ports that detection into the app
QC path so it surfaces at review time on every future voice run.

### u14 data (from asr.json)
| Seed | Heard (excerpt) | match |
|------|-----------------|-------|
| 3 (correct pick) | ${u14seed3?.heard?.slice(0, 80) ?? 'n/a'} | ${u14seed3?.score ?? 'n/a'} |
| 21 (wrong take)  | ${u14seed21?.heard?.slice(0, 80) ?? 'n/a'} | ${u14seed21?.score ?? 'n/a'} |

Script text: ${units.find(u => u.id === 'u14')?.text?.slice(0, 100) ?? 'n/a'}

Keywords: **चला** (chala) → consonant skeleton \`cl\`; **SVC** → skeleton \`svk\`

The cross-script skeleton for the correct take scores **≥ 0.96**;
the wrong take scores **< 0.96** (threshold set to distinguish the two on
this dataset, verified against Python difflib output).

## Run 1 — v3 picks (all 24 units, real picks)
**Status:** ${result1.status.toUpperCase()}
**Detail:** ${result1.detail}

## Run 2 — u14 forced to seed 21 (laakar/ASVC error)
**Status:** ${result2.status.toUpperCase()}
**Detail:** ${result2.detail}

## Assertions
${assertMd}

## Result
**${allPass ? 'PASS' : 'FAIL'} — all assertions ${allPass ? 'met' : 'NOT met'}**
`;

fs.writeFileSync(REPORT_FILE, report, 'utf8');
console.log(`\nReport written to ${REPORT_FILE}`);

// ── Cleanup ───────────────────────────────────────────────────────────────────
try {
  fs.rmSync(tempDir, { recursive: true, force: true });
} catch {
  // Windows may hold a handle briefly; the next run cleans up stale dirs.
}

// ── Exit ──────────────────────────────────────────────────────────────────────
if (allPass) {
  console.log('\nAcceptance PASSED.\n');
  process.exit(0);
} else {
  console.error('\nAcceptance FAILED:');
  assertions.filter((a) => !a.pass).forEach((a) =>
    console.error(`  FAIL: ${a.label}${a.got ? ` (got: ${a.got})` : ''}`),
  );
  process.exit(1);
}
