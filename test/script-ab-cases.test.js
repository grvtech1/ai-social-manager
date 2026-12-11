// Builds the A/B cases from a database FILE given by the caller, opened read-only. scripts/eval/script-ab-cases.mjs
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { buildCases, writeCases } from '../scripts/eval/script-ab-cases.mjs';

const made = [];
after(() => { for (const dir of made) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); });
const tempDir = () => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ab-cases-')); made.push(dir); return dir; };

function makeDb(rows) {
  const dir = tempDir();
  const file = path.join(dir, 'fake.db');
  const db = new DatabaseSync(file);
  db.exec('CREATE TABLE topics (id TEXT PRIMARY KEY, title TEXT NOT NULL, pillar TEXT NOT NULL, problem TEXT, audience TEXT, origin TEXT NOT NULL, created_at TEXT NOT NULL)');
  const ins = db.prepare('INSERT INTO topics (id, title, pillar, problem, audience, origin, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
  for (const r of rows) ins.run(r.id, r.title, r.pillar ?? 'tools', r.problem ?? 'PRIVATE PROBLEM TEXT', r.audience ?? 'PRIVATE AUDIENCE', 'manual', r.created_at);
  db.close();
  return { dir, file };
}
const sha = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const rows = [
  { id: 'u1', title: 'Made-up topic alpha', created_at: '2026-01-05' },
  { id: 'u2', title: 'Made-up topic beta', created_at: '2026-01-04', pillar: 'basics' },
  { id: 'u3', title: '  made-up TOPIC alpha ', created_at: '2026-01-03' },
  { id: 'u4', title: 'Made-up topic gamma', created_at: '2026-01-02' },
  { id: 'u5', title: 'Made-up topic delta', created_at: '2026-01-01' },
];

test('buildCases returns the newest distinct topics, title and pillar only, with neutral ids', () => {
  const { file } = makeDb(rows);
  const cases = buildCases(file, { limit: 3 });
  assert.deepEqual(cases, [
    { id: 't01', title: 'Made-up topic alpha', pillar: 'tools', language: 'hinglish' },
    { id: 't02', title: 'Made-up topic beta', pillar: 'basics', language: 'hinglish' },
    { id: 't03', title: 'Made-up topic gamma', pillar: 'tools', language: 'hinglish' },
  ]);
  assert.doesNotMatch(JSON.stringify(cases), /PRIVATE|u1|u2/);
});

test('buildCases never changes the database file and cannot write to it', () => {
  const { file } = makeDb(rows);
  const before = sha(file);
  buildCases(file, { limit: 5 });
  assert.equal(sha(file), before);
});

test('the limit defaults to 30 and never goes above 40', () => {
  const many = Array.from({ length: 60 }, (_, i) => ({ id: `u${i}`, title: `Made-up topic number ${i}`, created_at: `2026-02-${String(i + 1).padStart(2, '0')}` }));
  const { file } = makeDb(many);
  assert.equal(buildCases(file).length, 30);
  assert.equal(buildCases(file, { limit: 99 }).length, 40);
});

test('a missing database file is refused and not created', () => {
  const missing = path.join(os.tmpdir(), `no-such-${Date.now()}.db`);
  assert.throws(() => buildCases(missing), /not found|exist/i);
  assert.equal(fs.existsSync(missing), false);
});

test('a database without topics gives a plain error', () => {
  const dir = tempDir();
  const file = path.join(dir, 'empty.db');
  new DatabaseSync(file).close();
  assert.throws(() => buildCases(file), /topics/i);
});

test('writeCases writes the JSON array to the output path', () => {
  const { dir, file } = makeDb(rows);
  const out = path.join(dir, 'out', 'cases.json');
  const n = writeCases(file, out, { limit: 2 });
  assert.equal(n, 2);
  const parsed = JSON.parse(fs.readFileSync(out, 'utf8'));
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].title, 'Made-up topic alpha');
});

test('writeCases refuses to write over the database itself', () => {
  const { file } = makeDb(rows);
  const before = sha(file);
  assert.throws(() => writeCases(file, file), /database/i);
  assert.equal(sha(file), before);
});
