// Release check of the voice dictionary (W0.3, gate B). Prints three numbers for the newest scripts of a COPY of the database:
//   1. coverage: the share of word occurrences the table spells (gate: 90% or more)
//   2. the stop-and-ask list: words a script still needs spelled (gate: 15 or fewer on every script)
//   3. guessed words: spoken without a spelling in the table (gate: 0)
//   node scripts/voice-coverage.mjs --db <copy of the database> [--seed <file>] [--count 30] [--mode seed|older|growing|all]
// Never name the live database: make a copy first (node D:/reel-engine-scratch/tools/db-snapshot.mjs <copy>). It is opened read-only.
// Only counts are printed, never script text. Exit code 1 when a gate fails.
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../src/config.js';
import { seedOutPath } from '../src/voice/seed-build.js';
import { GATE, MODES, measure, readScripts } from './voice-coverage-lib.mjs';

const argOf = (name) => { const at = process.argv.indexOf(name); return at >= 0 ? process.argv[at + 1] ?? null : null; };
const mark = (ok) => (ok ? 'PASS' : 'FAIL');

function report(r) {
  console.log(`mode ${r.mode}: ${r.scripts} scripts, seed keys ${r.seedKeys}`);
  console.log(`  1. coverage of word occurrences: ${r.coveragePct}%   (gate >= ${GATE.coveragePct}%)  ${mark(r.coveragePct >= GATE.coveragePct)}`);
  console.log(`  2. stop-and-ask list: most ${r.listMax} words, mean ${r.listMean}, scripts over ${GATE.listMax}: ${r.over}   (gate <= ${GATE.listMax} on every script)  ${mark(r.listMax <= GATE.listMax)}`);
  console.log(`  3. guessed words: ${r.guessed}   (gate ${GATE.guessed})  ${mark(r.guessed <= GATE.guessed)}`);
  console.log(`  verdict: ${mark(r.pass)}`);
}

function main() {
  const db = argOf('--db');
  if (!db || !fs.existsSync(db)) { console.error('Name a copy of the database: --db <file>'); return 1; }
  if (path.resolve(db).toLowerCase() === paths.db.toLowerCase()) { console.error('That is the live database. Make a copy and name the copy.'); return 1; }
  const seedFile = argOf('--seed') ?? seedOutPath();
  if (!fs.existsSync(seedFile)) console.warn('No seed file: the table starts empty. Build it with scripts/build-voice-seed.mjs.');
  const count = Number(argOf('--count') ?? 30);
  const mode = argOf('--mode') ?? 'growing';
  const modes = mode === 'all' ? MODES : [mode];
  const scripts = readScripts(db);
  console.log(`${scripts.length} videos with a script in this copy; the newest ${Math.min(count, scripts.length)} are measured.`);
  const results = modes.map((m) => measure({ scripts, seedFile, count, mode: m }));
  results.forEach(report);
  return results.every((r) => r.pass) ? 0 : 1;
}

try {
  process.exitCode = main();
} catch (err) {
  console.error(err.message);
  process.exitCode = 1;
}
