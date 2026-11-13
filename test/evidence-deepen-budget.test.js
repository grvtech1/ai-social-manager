// 13 Nov 2026: a script draft asked the AI to summarise EVERY source of its topic (23 requests in one draft). A free Gemini key allows about
// 20 requests a day per model, so the one request that writes the script waited a day for the quota. Now the AI summarises at most a few
// sources (the most valuable first); the rest keep the plain summary, an existing AI summary is kept, and one AI failure stops AI calls.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { insertEvidence, getEvidence, deepenEvidence, AI_EXTRACT_PER_DRAFT } from '../src/research/evidence.js';
import { heuristicExtract } from '../src/research/extract.js';

let n = 0;
function addEvidence(db, { tier = 'reputable', published = '2026-11-10T00:00:00Z', method = null } = {}) {
  n += 1;
  const item = { url: `https://example.com/story-${n}`, title: `Story ${n}`, publisher: `Pub ${n}`, trust_tier: tier, summary: `Summary ${n}`, published_at: published };
  const ev = insertEvidence(db, item, method ? { ...heuristicExtract(item), extraction_method: method } : heuristicExtract(item));
  return ev.id;
}
const setup = () => {
  const db = freshDb();
  const settings = settingsFor(db, { ai: { provider: 'gemini' } });
  const calls = [];
  const deps = {
    fetch: async () => ({ ok: false }),
    extract: async ({ item }) => { calls.push(item.id); return { ...heuristicExtract(item), extraction_method: 'ai:test/model' }; },
  };
  return { db, settings, calls, deps };
};

test('25 sources: the AI is asked for at most the budget, not for every source', async () => {
  const { db, settings, calls, deps } = setup();
  const ids = Array.from({ length: 25 }, () => addEvidence(db));
  const out = await deepenEvidence({ db, secrets: null, settings, evidenceIds: ids, deps });
  assert.equal(calls.length, AI_EXTRACT_PER_DRAFT);
  assert.equal(out.length, 25, 'every source is still processed');
  assert.equal(out.filter((r) => r.method.startsWith('ai:')).length, AI_EXTRACT_PER_DRAFT);
  assert.equal(out.filter((r) => r.method === 'heuristic').length, 25 - AI_EXTRACT_PER_DRAFT);
  db.close();
});

test('the budget goes to primary sources first, then the newest', async () => {
  const { db, settings, calls, deps } = setup();
  const community = addEvidence(db, { tier: 'community', published: '2026-11-12T00:00:00Z' });
  const old = addEvidence(db, { tier: 'reputable', published: '2026-10-01T00:00:00Z' });
  const fresh = addEvidence(db, { tier: 'reputable', published: '2026-11-12T00:00:00Z' });
  const primary = addEvidence(db, { tier: 'primary', published: '2026-09-01T00:00:00Z' });
  await deepenEvidence({ db, secrets: null, settings, evidenceIds: [community, old, fresh, primary], aiBudget: 2, deps });
  assert.deepEqual(calls, [primary, fresh]);
  assert.equal(getEvidence(db, community).extraction_method, 'heuristic');
  assert.equal(getEvidence(db, old).extraction_method, 'heuristic');
  db.close();
});

test('a source that already has an AI summary keeps it: no request, and no plain summary replaces it', async () => {
  const { db, settings, calls, deps } = setup();
  const done = addEvidence(db, { method: 'ai:gemini/gemini-4-hydrogen' });
  const other = addEvidence(db);
  const out = await deepenEvidence({ db, secrets: null, settings, evidenceIds: [done, other], deps });
  assert.deepEqual(calls, [other]);
  assert.equal(getEvidence(db, done).extraction_method, 'ai:gemini/gemini-4-hydrogen');
  assert.equal(out.find((r) => r.id === done).kept, true);
  db.close();
});

test('one AI failure (a spent quota) stops the AI calls: the failed source and the rest keep the plain summary', async () => {
  const { db, settings, deps } = setup();
  let asked = 0;
  deps.extract = async () => { asked += 1; throw new Error('429 daily quota'); };
  const ids = Array.from({ length: 6 }, () => addEvidence(db));
  const logs = [];
  const out = await deepenEvidence({ db, secrets: null, settings, evidenceIds: ids, deps, log: (m) => logs.push(m) });
  assert.equal(asked, 1, 'asked once, then stopped');
  assert.ok(out.every((r) => r.method === 'heuristic'));
  assert.ok(logs.some((m) => /AI extraction skipped/.test(m)));
  db.close();
});

test('without a main AI nothing is asked, and the log says nothing about a limit', async () => {
  const db = freshDb();
  const settings = settingsFor(db, { ai: { provider: 'template' } });
  let asked = 0;
  const logs = [];
  const ids = Array.from({ length: 5 }, () => addEvidence(db));
  await deepenEvidence({ db, secrets: null, settings, evidenceIds: ids, deps: { fetch: async () => ({ ok: false }), extract: async () => { asked += 1; } }, log: (m) => logs.push(m) });
  assert.equal(asked, 0);
  assert.equal(logs.length, 0);
  db.close();
});

test('the log says how many sources kept the plain summary when the budget ran out', async () => {
  const { db, settings, deps } = setup();
  const ids = Array.from({ length: 7 }, () => addEvidence(db));
  const logs = [];
  await deepenEvidence({ db, secrets: null, settings, evidenceIds: ids, aiBudget: 3, deps, log: (m) => logs.push(m) });
  assert.ok(logs.some((m) => /3 most valuable sources only; 4 more keep the plain summary/.test(m)), logs.join(' | '));
  db.close();
});
