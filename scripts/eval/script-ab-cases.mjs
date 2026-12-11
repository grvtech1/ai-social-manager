// Builds the cases file for the script A/B harness from a database FILE given as an argument (a copy is best).
// The file is opened READ-ONLY and only topic titles and pillars are read: no captions, no personal fields.
//
//   node scripts/eval/script-ab-cases.mjs <database-file> <output-cases.json> [--limit=30]
//
// Ids are neutral (t01, t02, ...): the database ids are not copied.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const DEFAULT_LIMIT = 30;
const MAX_LIMIT = 40;
const normalized = (title) => String(title ?? '').trim().replace(/\s+/g, ' ').toLowerCase();

/** The newest distinct topics as [{ id, title, pillar, language }]. */
export function buildCases(dbPath, { limit = DEFAULT_LIMIT } = {}) {
  if (!fs.existsSync(dbPath)) throw new Error(`Database file not found: ${dbPath}`);
  const cap = Math.min(Math.max(1, Math.trunc(Number(limit)) || DEFAULT_LIMIT), MAX_LIMIT);
  const db = new DatabaseSync(dbPath, { readOnly: true });
  let rows;
  try {
    rows = db.prepare('SELECT title, pillar FROM topics ORDER BY created_at DESC, rowid DESC').all();
  } catch (err) {
    throw new Error(`Could not read the topics table (${String(err.message).slice(0, 120)})`);
  } finally {
    db.close();
  }
  const seen = new Set();
  const picked = [];
  for (const row of rows) {
    const key = normalized(row.title);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    picked.push({ title: String(row.title).trim().replace(/\s+/g, ' '), pillar: row.pillar });
    if (picked.length >= cap) break;
  }
  return picked.map((p, i) => ({ id: `t${String(i + 1).padStart(2, '0')}`, title: p.title, pillar: p.pillar, language: 'hinglish' }));
}

/** Writes the cases JSON to outPath (never over the database itself); returns how many cases were written. */
export function writeCases(dbPath, outPath, opts = {}) {
  if (path.resolve(dbPath) === path.resolve(outPath)) throw new Error('The output path is the database file: refusing to write over the database');
  const cases = buildCases(dbPath, opts);
  fs.mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true });
  fs.writeFileSync(outPath, `${JSON.stringify(cases, null, 2)}\n`);
  return cases.length;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const args = process.argv.slice(2);
  const [dbPath, outPath] = args.filter((a) => !a.startsWith('--'));
  const limitArg = args.find((a) => a.startsWith('--limit='));
  if (!dbPath || !outPath) {
    process.stderr.write('Usage: node scripts/eval/script-ab-cases.mjs <database-file> <output-cases.json> [--limit=30]\n');
    process.exit(1);
  }
  try {
    const n = writeCases(dbPath, outPath, { limit: limitArg ? Number(limitArg.slice(8)) : DEFAULT_LIMIT });
    process.stdout.write(`Wrote ${n} case(s) to ${outPath}\n`);
  } catch (err) {
    process.stderr.write(`${err.message}\n`);
    process.exit(1);
  }
}
