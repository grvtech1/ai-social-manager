// Third fix pass for the Groq and Cloudflare legs (4 Nov 2026): a skipped leg is transient for the quota wall, re-saving the same key
// cannot reset the budget, Neurons are reserved at their worst case and settled (errors keep the reservation, an unknown model fails
// closed), and a budget row with a broken shape fails closed. fetch is mocked: NO network, no real key.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { freshDb, settingsFor } from './helpers.js';
import { structuredCall, forgetLegFailures } from '../src/ai/llm.js';
import { circuitStatus, recordFailure, resetAllCircuits } from '../src/ai/circuit-breaker.js';
import { clearProviderHealth } from '../src/ai/provider-health.js';
import { providerById } from '../src/ai/provider-registry.js';
import { legBudgetClaim, legBudgetSummary, promptTokenEstimate, worstCaseNeurons } from '../src/ai/leg-budget.js';
import { secretWillChange } from '../src/ai/leg-endpoint.js';
import { nowIso } from '../src/core/util.js';
import { json, ok, busy, routedFetch, fakeSecrets } from './ai-leg-helpers.js';

const schema = z.object({ title: z.string() });
const CF = ['cloudflare_api_token', 'cloudflare_account_id'];
const BOTH = ['groq_api_key', ...CF];
const orderOnly = (db, ai = {}) => {
  const base = settingsFor(db, { ai: { cacheResponses: false, ...ai } });
  return { ...base, ai: { ...base.ai, taskProviders: {} } };
};
const DAY = Date.UTC(2026, 10, 4, 9, 0, 0);
const NEXT_DAY = Date.UTC(2026, 10, 5, 1, 0, 0);
const MIDNIGHT = '2026-11-05T00:00:00.000Z';
const call = (db, settings, secrets, ms, over = {}) => structuredCall({ db, secrets, settings, task: 'script', privacyClass: 'public', system: 'sys', user: 'usr', schema, schemaName: 'fixes3.test.v1', now: () => ms, ...over });
const seed = (db, legs, day = '2026-11-04') => db.run("INSERT INTO settings (key, value_json, updated_at) VALUES ('ai_leg_budget', ?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json", JSON.stringify({ day, legs }), nowIso());
const seedRaw = (db, text) => db.run("INSERT INTO settings (key, value_json, updated_at) VALUES ('ai_leg_budget', ?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json", text, nowIso());
const sumOf = (db, id, ms = DAY) => legBudgetSummary(db, ms).find((l) => l.id === id);
const withUsage = (model, input, output) => () => json(200, { model, choices: [{ message: { content: '{"title":"ok"}' } }], usage: { prompt_tokens: input, completion_tokens: output } });
const cf = providerById('cloudflare');
const worst = (model) => worstCaseNeurons(cf, model, promptTokenEstimate('sys', 'usr'));

test.beforeEach(() => { resetAllCircuits(); clearProviderHealth(); });

// ── 1. A skipped or unspent leg is transient for the quota wall ─────────────

test('Gemini skipped by its open circuit and Groq out of budget (no main AI): a retryable error, not a wait until 00:00 UTC', async (t) => {
  const db = freshDb();
  seed(db, { groq: { calls: 800, tokens: 0, neurons: 0, spentUntil: null } });
  for (let i = 0; i < 3; i += 1) recordFailure('gemini');
  assert.equal(circuitStatus('gemini'), 'open');
  const fetch = routedFetch([]);
  t.mock.method(globalThis, 'fetch', fetch);
  await assert.rejects(call(db, orderOnly(db, { fallbackChain: ['gemini', 'groq'] }), fakeSecrets(['gemini_api_key', 'groq_api_key']), DAY), (err) => {
    assert.notEqual(err.code, 'ai_quota');
    assert.equal(err.details?.retryAfter ?? null, null);
    assert.equal(err.retryable, true);
    return true;
  });
  assert.equal(fetch.requests.length, 0);
});

test('the wall needs every leg that is in the order AND has a key to be spent: a leg with no key does not count, a skipped one does', async (t) => {
  const db = freshDb();
  seed(db, { groq: { calls: 800, tokens: 0, neurons: 0, spentUntil: null } });
  t.mock.method(globalThis, 'fetch', routedFetch([]));
  // Gemini is in the order but has no key: only Groq is tried, and it was really spent -> the wall.
  await assert.rejects(call(db, orderOnly(db, { fallbackChain: ['gemini', 'groq'] }), fakeSecrets(['groq_api_key']), DAY), (err) => err.code === 'ai_quota' && err.details.retryAfter === MIDNIGHT);
});

test('a leg spent on some models only (the others busy) is not a spent day: retryable, no wall', async (t) => {
  const db = freshDb();
  const dayLimit = () => json(429, { error: { message: 'Rate limit reached on requests per day (RPD): Limit 1000.', type: 'requests', code: 'rate_limit_exceeded' } }, { 'retry-after': '864' });
  let n = 0;
  t.mock.method(globalThis, 'fetch', routedFetch([['api.groq.com', () => (n++ % 2 === 0 ? dayLimit() : busy())]]));
  await assert.rejects(call(db, orderOnly(db, { fallbackChain: ['groq'] }), fakeSecrets(['groq_api_key']), DAY), (err) => {
    assert.equal(err.details?.retryAfter ?? null, null);
    assert.equal(err.retryable, true);
    return true;
  });
});

// ── 2. Saving the same key again cannot reset the budget ────────────────────

test('re-saving the same value keeps the leg\'s budget (the circuit is still asked again); a different value restarts it', (t) => {
  t.mock.method(Date, 'now', () => DAY); // forgetLegFailures reads the real clock; the seeded budget is the 4 Nov day
  const db = freshDb();
  const spent = { calls: 800, tokens: 160_000, neurons: 7_900, spentUntil: MIDNIGHT };
  seed(db, { groq: spent, cloudflare: spent });
  for (let i = 0; i < 3; i += 1) recordFailure('groq');
  forgetLegFailures('groq_api_key', db, { changed: false });
  assert.equal(circuitStatus('groq'), 'closed', 'the circuit is asked again either way');
  assert.deepEqual([sumOf(db, 'groq').calls, sumOf(db, 'groq').limitReached], [800, true], 'the budget stays');
  forgetLegFailures('cloudflare_account_id', db, { changed: false });
  assert.equal(sumOf(db, 'cloudflare').limitReached, true);
  forgetLegFailures('groq_api_key', db, { changed: true });
  assert.deepEqual([sumOf(db, 'groq').calls, sumOf(db, 'groq').limitReached], [0, false]);
  assert.equal(sumOf(db, 'cloudflare').limitReached, true, 'another leg is untouched');
  forgetLegFailures('cloudflare_api_token', db);
  assert.equal(sumOf(db, 'cloudflare').limitReached, false, 'the default (no option) is a change');
});

test('secretWillChange compares in memory only: same value false, different true, nothing stored true, unreadable false', async () => {
  const store = (value, { throws = false } = {}) => ({ has: () => value !== null, get: async () => { if (throws) throw new Error('DPAPI'); return value; } });
  assert.equal(await secretWillChange(store('gsk_same'), 'groq_api_key', 'gsk_same'), false);
  assert.equal(await secretWillChange(store('gsk_old'), 'groq_api_key', 'gsk_new'), true);
  assert.equal(await secretWillChange(store(null), 'groq_api_key', 'gsk_new'), true);
  assert.equal(await secretWillChange(store('x', { throws: true }), 'groq_api_key', 'gsk_new'), false, 'fail closed');
  const src = readFileSync(new URL('../src/web/api-core.js', import.meta.url), 'utf8');
  assert.match(src, /secretWillChange\(secrets, name, value\)/);
  assert.match(src, /forgetLegFailures\(name, db, \{ changed \}\)/);
});

// ── 3. Neurons: errors keep the worst case, parallel calls reserve it, an unknown model fails closed ──

test('a timeout, a dropped connection, a 5xx or a 429 after the request was sent counts the worst case for that model', async (t) => {
  const settings = (db) => orderOnly(db, { fallbackChain: ['cloudflare'] });
  const models = ['@cf/openai/gpt-oss-120b', '@cf/openai/gpt-oss-20b', '@cf/meta/llama-3.3-70b-instruct-fp8-fast'];
  const expected = models.reduce((sum, m) => sum + worst(m), 0);
  const cases = {
    timeout: async () => { throw Object.assign(new Error('aborted'), { name: 'AbortError' }); },
    dropped: async () => { throw new Error('socket hang up'); },
    server: async () => busy(),
    limited: async () => json(429, { errors: [{ code: 3040, message: 'Capacity temporarily exceeded, please try again.' }] }),
  };
  for (const [name, fetch] of Object.entries(cases)) {
    const db = freshDb();
    t.mock.method(globalThis, 'fetch', fetch);
    await assert.rejects(call(db, settings(db), fakeSecrets(CF), DAY));
    assert.ok(Math.abs(sumOf(db, 'cloudflare').neurons - expected) < 0.05, `${name}: ${sumOf(db, 'cloudflare').neurons} vs ${expected}`);
    t.mock.restoreAll();
  }
});

test('a reply with usage settles the reservation to the real Neurons; the worst case does not stay', async (t) => {
  const db = freshDb();
  t.mock.method(globalThis, 'fetch', routedFetch([['api.cloudflare.com', withUsage('@cf/openai/gpt-oss-120b', 2000, 4500)]]));
  await call(db, orderOnly(db, { fallbackChain: ['cloudflare'] }), fakeSecrets(CF), DAY);
  assert.ok(Math.abs(sumOf(db, 'cloudflare').neurons - 370.455) < 0.05, String(sumOf(db, 'cloudflare').neurons));
});

test('parallel Cloudflare calls reserve their worst case: ten at once cannot pass 8,000 Neurons together', async (t) => {
  const db = freshDb();
  seed(db, { cloudflare: { calls: 0, tokens: 0, neurons: 6_000, spentUntil: null } });
  const per = worst('@cf/openai/gpt-oss-120b');
  let allowed = 0;
  while (6_000 + (allowed + 1) * per < 8_000) allowed += 1;
  assert.ok(allowed >= 2 && allowed < 10, `the test needs a few calls to fit (${allowed})`);
  let sent = 0;
  t.mock.method(globalThis, 'fetch', async () => { sent += 1; await new Promise((r) => setTimeout(r, 5)); return withUsage('@cf/openai/gpt-oss-120b', 100, 100)(); });
  const settings = orderOnly(db, { fallbackChain: ['cloudflare'] });
  const secrets = fakeSecrets(CF);
  const results = await Promise.allSettled(Array.from({ length: 10 }, (_, i) => call(db, settings, secrets, DAY, { user: `q${i}` })));
  assert.equal(sent, allowed);
  assert.ok(results.filter((r) => r.status === 'rejected').every((r) => r.reason.code === 'ai_quota'));
  assert.ok(Math.abs(sumOf(db, 'cloudflare').neurons - (6_000 + allowed * 10)) < 0.1, 'settled to the real usage afterwards');
});

test('a model with no Neuron rate is refused, not counted as 0 (the claim says so and counts nothing)', () => {
  const db = freshDb();
  const unrated = { ...cf, neuronsPerMillionTokens: {} };
  const claim = legBudgetClaim(db, unrated, '@cf/openai/gpt-oss-120b', 100, DAY);
  assert.equal(claim.refused.code, 'leg_rate_missing');
  assert.match(claim.refused.message, /no Neuron rate/);
  assert.equal(claim.blocked, null);
  assert.equal(sumOf(db, 'cloudflare').calls, 0);
  assert.equal(legBudgetClaim(db, { ...providerById('groq') }, 'openai/gpt-oss-120b', 100, DAY).refused, null, 'a leg not counted in Neurons needs no rate');
});

// ── 4. A budget row with a valid day but a broken shape fails closed ────────

test('a valid day with a broken per-leg shape fails CLOSED for the rest of the UTC day, then the new day starts clean', async (t) => {
  const bad = [
    '{"day":"2026-11-04","legs":"x"}', '{"day":"2026-11-04","legs":[]}', '{"day":"2026-11-04","legs":{"groq":"x"}}',
    '{"day":"2026-11-04","legs":{"groq":null}}', '{"day":"2026-11-04","legs":{"groq":{"calls":"abc"}}}',
    '{"day":"2026-11-04","legs":{"groq":{"calls":-1}}}', '{"day":"2026-11-04","legs":{"groq":{"tokens":null}}}', '{"day":"2026-11-04","legs":{"cloudflare":{"neurons":"1e3"}}}',
  ];
  for (const raw of bad) {
    const db = freshDb();
    seedRaw(db, raw);
    const leg = raw.includes('cloudflare') ? 'cloudflare' : 'groq';
    const fetch = routedFetch([['api.groq.com', ok('openai/gpt-oss-120b')], ['api.cloudflare.com', ok('@cf/openai/gpt-oss-120b')]]);
    t.mock.method(globalThis, 'fetch', fetch);
    const settings = orderOnly(db, { fallbackChain: [leg] });
    const secrets = fakeSecrets(leg === 'groq' ? ['groq_api_key'] : CF);
    await assert.rejects(call(db, settings, secrets, DAY), (err) => err.code === 'ai_quota' && /daily limit reached/i.test(err.message), raw);
    assert.equal(fetch.requests.length, 0, raw);
    assert.equal((await call(db, settings, secrets, NEXT_DAY)).provider, leg, `${raw}: next UTC day is clean`);
    t.mock.restoreAll();
  }
});

test('a row with missing legs or missing counters is fine (they start at zero)', () => {
  const db = freshDb();
  seedRaw(db, '{"day":"2026-11-04"}');
  assert.equal(sumOf(db, 'groq').limitReached, false);
  seedRaw(db, '{"day":"2026-11-04","legs":{"groq":{"calls":3}}}');
  assert.deepEqual([sumOf(db, 'groq').calls, sumOf(db, 'groq').limitReached], [3, false]);
});
