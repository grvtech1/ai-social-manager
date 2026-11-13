// 13 Nov 2026: a script draft asked the AI to summarise EVERY source of its topic (23 requests in one draft). A free Gemini key allows about
// 20 requests a day per model, so the one request that writes the script waited a day for the quota. Now the AI summarises at most a few
// sources (the most valuable first); the rest keep the plain summary, an existing AI summary is kept, and one AI failure stops AI calls.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { insertEvidence, getEvidence, deepenEvidence, bySourceValue, AI_EXTRACT_PER_DRAFT } from '../src/research/evidence.js';
import { heuristicExtract, readHash } from '../src/research/extract.js';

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

// an AI summary stamped with the fingerprint of the text it was made from (what aiExtract writes)
const stamp = (db, id, label = 'ai:gemini/gemini-4-hydrogen') => db.run('UPDATE evidence SET extraction_method = ? WHERE id = ?', `${label}#${readHash(getEvidence(db, id))}`, id);

test('a source whose AI summary still matches its text keeps it: no request, and no plain summary replaces it', async () => {
  const { db, settings, calls, deps } = setup();
  const done = addEvidence(db);
  stamp(db, done);
  const stamped = getEvidence(db, done).extraction_method;
  const other = addEvidence(db);
  const out = await deepenEvidence({ db, secrets: null, settings, evidenceIds: [done, other], deps });
  assert.deepEqual(calls, [other]);
  assert.equal(getEvidence(db, done).extraction_method, stamped);
  assert.equal(out.find((r) => r.id === done).kept, true);
  db.close();
});

test('the page changed since the AI summary: the summary is stale, so it is made again (and a plain one replaces it when the budget is spent)', async () => {
  const { db, settings, calls, deps } = setup();
  const id = addEvidence(db);
  db.run("UPDATE evidence SET excerpt = 'Plan costs $20 per month.' WHERE id = ?", id);
  stamp(db, id);
  deps.fetch = async () => ({ ok: true, excerpt: 'Plan costs $25 per month.', contentHash: 'h2' });
  await deepenEvidence({ db, secrets: null, settings, evidenceIds: [id], deps });
  assert.deepEqual(calls, [id], 'asked again for the changed page');
  assert.match(getEvidence(db, id).extraction_method, /^ai:test\/model/);
  // budget spent: the stale AI facts are not kept next to the new text
  db.run("UPDATE evidence SET excerpt = 'Plan costs $20 per month.' WHERE id = ?", id);
  stamp(db, id);
  await deepenEvidence({ db, secrets: null, settings, evidenceIds: [id], aiBudget: 0, deps });
  assert.equal(getEvidence(db, id).extraction_method, 'heuristic');
  db.close();
});

test('an older AI summary without a fingerprint is kept only while the page text did not change and there was page text', async () => {
  const { db, settings, calls, deps } = setup();
  const withText = addEvidence(db, { method: 'ai:gemini/old' });
  db.run("UPDATE evidence SET excerpt = 'Same text.' WHERE id = ?", withText);
  const noText = addEvidence(db, { method: 'ai:gemini/old' });
  deps.fetch = async () => ({ ok: true, excerpt: 'Same text.', contentHash: 'h' });
  await deepenEvidence({ db, secrets: null, settings, evidenceIds: [withText, noText], deps });
  assert.ok(!calls.includes(withText), 'unchanged text: kept');
  assert.ok(calls.includes(noText), 'the AI had no page text then: made again');
  db.close();
});

test('a retracted source never gets an AI request', async () => {
  const { db, settings, calls, deps } = setup();
  const gone = addEvidence(db, { tier: 'primary' });
  db.run("UPDATE evidence SET status = 'retracted' WHERE id = ?", gone);
  const live = addEvidence(db);
  await deepenEvidence({ db, secrets: null, settings, evidenceIds: [gone, live], deps });
  assert.deepEqual(calls, [live]);
  db.close();
});

test('a spent quota stops the AI calls (the failed source and the rest keep the plain summary)', async () => {
  const { db, settings, deps } = setup();
  let asked = 0;
  deps.extract = async () => { asked += 1; throw Object.assign(new Error('daily quota'), { code: 'ai_quota' }); };
  const ids = Array.from({ length: 6 }, () => addEvidence(db));
  const logs = [];
  const out = await deepenEvidence({ db, secrets: null, settings, evidenceIds: ids, deps, log: (m) => logs.push(m) });
  assert.equal(asked, 1, 'asked once, then stopped');
  assert.ok(out.every((r) => r.method === 'heuristic'));
  assert.ok(logs.some((m) => /AI extraction stopped/.test(m)));
  db.close();
});

test('a bad answer for one source does not stop the AI for the next ones', async () => {
  const { db, settings, deps } = setup();
  let asked = 0;
  deps.extract = async ({ item }) => { asked += 1; if (asked === 1) throw new Error('The AI response did not match the expected structure'); return { ...heuristicExtract(item), extraction_method: 'ai:test/model' }; };
  const ids = Array.from({ length: 4 }, () => addEvidence(db));
  const out = await deepenEvidence({ db, secrets: null, settings, evidenceIds: ids, deps });
  assert.equal(asked, 4, 'the budget of 4 was used');
  assert.equal(out.filter((r) => r.method.startsWith('ai:')).length, 3);
  db.close();
});

test('sources with no tier or no date sort last, and a missing id is skipped', async () => {
  const { db, settings, calls, deps } = setup();
  const dated = addEvidence(db, { tier: 'reputable', published: '2026-11-01T00:00:00Z' });
  const noDate = addEvidence(db, { tier: 'reputable', published: null });
  const noTier = addEvidence(db, { tier: 'community' });
  db.run("UPDATE evidence SET trust_tier = 'unrated' WHERE id = ?", noTier); // the column cannot be null, but an unknown value must still sort last
  await deepenEvidence({ db, secrets: null, settings, evidenceIds: [noTier, 'ev_missing', noDate, dated], aiBudget: 3, deps });
  assert.deepEqual(calls, [dated, noDate, noTier]);
  db.close();
});

test('the prompt shows its first 8 sources in the same value order the AI summaries were given in', () => {
  const rows = [{ id: 'a', trust_tier: 'community', published_at: '2026-11-12' }, { id: 'b', trust_tier: 'primary', published_at: '2026-09-01' }, { id: 'c', trust_tier: 'reputable', published_at: '2026-11-11' }];
  assert.deepEqual([...rows].sort(bySourceValue).map((r) => r.id), ['b', 'c', 'a']);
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
