// OpenRouter as the free leg after Gemini (src/ai/llm.js + provider-registry.js). fetch is mocked: no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { freshDb, settingsFor } from './helpers.js';
import { structuredCall, forgetLegFailures } from '../src/ai/llm.js';
import { spendSummary } from '../src/core/costs.js';
import { resetAllCircuits, circuitStatus, recordFailure } from '../src/ai/circuit-breaker.js';
import { KEYS, json, ok, busy, noCredit, routedFetch, fakeSecrets } from './ai-leg-helpers.js';

const schema = z.object({ title: z.string() });
const PRIMARY = { ai: { provider: 'openai_compatible', openaiCompatible: { label: 't', baseUrl: 'http://127.0.0.1:9971/v1', model: 'm', inputPerMTok: 0, outputPerMTok: 0 }, cacheResponses: false } };
// The main AI → free fallback path is for tasks without a per-task pick in Settings → AI ('variant': same size estimate as a
// script). A per-task pick (script, ideas, ...) skips the main AI: test/ai-task-routing.test.js.
const args = (db, settings, secrets, over = {}) => ({ db, secrets, settings, task: 'variant', system: 'sys', user: 'usr', schema, schemaName: 'leg.test.v1', ...over });

test.beforeEach(() => resetAllCircuits());

test('main AI out of credit and Gemini busy on every model: OpenRouter answers at $0 with its own key only', async (t) => {
  const db = freshDb();
  const settings = settingsFor(db, PRIMARY);
  const secrets = fakeSecrets(['openai_api_key', 'gemini_api_key', 'openrouter_api_key']);
  const fetch = routedFetch([['127.0.0.1:9971', noCredit], ['generativelanguage.googleapis.com', busy], ['openrouter.ai', ok('nvidia/nemotron-3-ultra-550b-a55b:free')]]);
  t.mock.method(globalThis, 'fetch', fetch);

  const res = await structuredCall(args(db, settings, secrets));
  assert.equal(res.provider, 'openrouter');
  assert.equal(res.usd, 0);
  assert.deepEqual(res.data, { title: 'ok' });

  const or = fetch.requests.filter((r) => r.host === 'openrouter.ai');
  assert.equal(or.length, 1);
  assert.equal(or[0].url, 'https://openrouter.ai/api/v1/chat/completions');
  assert.equal(or[0].auth, `Bearer ${KEYS.openrouter_api_key}`);
  assert.equal(or[0].body.model, 'nvidia/nemotron-3-ultra-550b-a55b:free');
  assert.equal(Object.hasOwn(or[0].body, 'response_format'), false, 'no response_format for OpenRouter free models');
  // Each key went only to its own host.
  for (const r of fetch.requests) {
    const expected = { '127.0.0.1': KEYS.openai_api_key, 'generativelanguage.googleapis.com': KEYS.gemini_api_key, 'openrouter.ai': KEYS.openrouter_api_key }[r.host];
    assert.equal(r.auth, `Bearer ${expected}`, r.url);
  }

  const row = db.get("SELECT * FROM cost_ledger WHERE provider = 'openrouter'");
  assert.ok(row, 'the OpenRouter call is in the cost ledger');
  assert.equal(row.actual_usd, 0);
  assert.equal(row.estimated_usd, 0);
  assert.equal(row.model, 'nvidia/nemotron-3-ultra-550b-a55b:free');
});

test('with no main AI (the default) and only an OpenRouter key, OpenRouter writes', async (t) => {
  const db = freshDb();
  const settings = settingsFor(db, { ai: { cacheResponses: false } });
  const fetch = routedFetch([['openrouter.ai', ok()]]);
  t.mock.method(globalThis, 'fetch', fetch);
  const res = await structuredCall(args(db, settings, fakeSecrets(['openrouter_api_key'])));
  assert.equal(res.provider, 'openrouter');
  assert.equal(fetch.requests.length, 1);
});

test('the model he set for OpenRouter is used', async (t) => {
  const db = freshDb();
  const settings = settingsFor(db, { ai: { cacheResponses: false, fallbackModels: { openrouter: 'google/gemma-4-31b-it:free' } } });
  const fetch = routedFetch([['openrouter.ai', ok()]]);
  t.mock.method(globalThis, 'fetch', fetch);
  await structuredCall(args(db, settings, fakeSecrets(['openrouter_api_key'])));
  assert.equal(fetch.requests[0].body.model, 'google/gemma-4-31b-it:free');
});

test('a paid OpenRouter id that slipped past the settings check is never sent; the free backups answer', async (t) => {
  const db = freshDb();
  const base = settingsFor(db, { ai: { cacheResponses: false } });
  const settings = { ...base, ai: { ...base.ai, fallbackModels: { ...base.ai.fallbackModels, openrouter: 'openai/gpt-4o' } } };
  const fetch = routedFetch([['openrouter.ai', ok()]]);
  t.mock.method(globalThis, 'fetch', fetch);
  const res = await structuredCall(args(db, settings, fakeSecrets(['openrouter_api_key'])));
  assert.equal(res.provider, 'openrouter');
  assert.ok(fetch.requests.every((r) => r.body.model.endsWith(':free')), 'only :free ids were sent');
  assert.equal(fetch.requests.some((r) => r.body.model === 'openai/gpt-4o'), false);
});

test('when every OpenRouter model fails, the error names the paid-model refusal clearly', async (t) => {
  const db = freshDb();
  const base = settingsFor(db, { ai: { cacheResponses: false } });
  const settings = { ...base, ai: { ...base.ai, fallbackModels: { ...base.ai.fallbackModels, openrouter: 'openai/gpt-4o' } } };
  t.mock.method(globalThis, 'fetch', routedFetch([['openrouter.ai', busy]]));
  await assert.rejects(structuredCall(args(db, settings, fakeSecrets(['openrouter_api_key']))), (err) => {
    assert.match(err.message, /openai\/gpt-4o/);
    assert.match(err.message, /not a free model/);
    return true;
  });
});

test('the fallback order is his: OpenRouter before Gemini when he puts it first', async (t) => {
  const db = freshDb();
  const settings = settingsFor(db, { ai: { cacheResponses: false, fallbackChain: ['openrouter', 'gemini'] } });
  const fetch = routedFetch([['openrouter.ai', ok()], ['generativelanguage.googleapis.com', ok()]]);
  t.mock.method(globalThis, 'fetch', fetch);
  const res = await structuredCall(args(db, settings, fakeSecrets(['gemini_api_key', 'openrouter_api_key'])));
  assert.equal(res.provider, 'openrouter');
  assert.equal(fetch.requests.some((r) => r.host === 'generativelanguage.googleapis.com'), false);
});

test('a leg left out of the order is never called, even with its key stored', async (t) => {
  const db = freshDb();
  const settings = settingsFor(db, { ai: { cacheResponses: false, fallbackChain: ['gemini'] } });
  const fetch = routedFetch([['generativelanguage.googleapis.com', busy]]);
  t.mock.method(globalThis, 'fetch', fetch);
  await assert.rejects(structuredCall(args(db, settings, fakeSecrets(['gemini_api_key', 'openrouter_api_key']))));
  assert.equal(fetch.requests.some((r) => r.host === 'openrouter.ai'), false);
});

test('three failing calls open OpenRouter\'s circuit: the next call skips it without a request', async (t) => {
  const db = freshDb();
  const settings = settingsFor(db, { ai: { cacheResponses: false } });
  const secrets = fakeSecrets(['openrouter_api_key']);
  const fetch = routedFetch([['openrouter.ai', busy]]);
  t.mock.method(globalThis, 'fetch', fetch);
  for (let i = 0; i < 3; i += 1) await assert.rejects(structuredCall(args(db, settings, secrets)));
  assert.equal(circuitStatus('openrouter'), 'open');
  const before = fetch.requests.length;
  await assert.rejects(structuredCall(args(db, settings, secrets)), (err) => {
    assert.match(err.message, /skipped/i);
    return true;
  });
  assert.equal(fetch.requests.length, before, 'no request while the circuit is open');
});

test('one call where all three OpenRouter models fail counts once, not three times', async (t) => {
  const db = freshDb();
  const settings = settingsFor(db, { ai: { cacheResponses: false } });
  const fetch = routedFetch([['openrouter.ai', busy]]);
  t.mock.method(globalThis, 'fetch', fetch);
  await assert.rejects(structuredCall(args(db, settings, fakeSecrets(['openrouter_api_key']))));
  assert.equal(fetch.requests.length, 3, 'the default model and both backups were tried');
  assert.equal(circuitStatus('openrouter'), 'closed');
});

test('a spent OpenRouter day (429) moves on to the next leg', async (t) => {
  const db = freshDb();
  const settings = settingsFor(db, { ai: { cacheResponses: false, fallbackChain: ['openrouter', 'gemini'] } });
  const limited = () => json(429, { error: { code: 429, message: 'Rate limit exceeded: free-models-per-day' } }, { 'X-RateLimit-Remaining': '0' });
  const fetch = routedFetch([['openrouter.ai', limited], ['generativelanguage.googleapis.com', ok()]]);
  t.mock.method(globalThis, 'fetch', fetch);
  const res = await structuredCall(args(db, settings, fakeSecrets(['gemini_api_key', 'openrouter_api_key'])));
  assert.equal(res.provider, 'gemini');
});

test('the budget guard is unchanged: a paid main AI over its budget is refused and no free leg is called', async (t) => {
  const db = freshDb();
  const settings = settingsFor(db, {
    ai: { provider: 'openai_compatible', openaiCompatible: { label: 't', baseUrl: 'https://api.openai.com/v1', model: 'gpt-x', inputPerMTok: 5, outputPerMTok: 15 }, cacheResponses: false },
    budget: { dailyUsd: 0.0001, monthlyUsd: 1, perJobMaxUsd: 1 },
  });
  const fetch = routedFetch([['openrouter.ai', ok()]]);
  t.mock.method(globalThis, 'fetch', fetch);
  await assert.rejects(structuredCall(args(db, settings, fakeSecrets(['openai_api_key', 'openrouter_api_key']))), (err) => err.code === 'budget_exceeded');
  assert.equal(fetch.requests.length, 0);
});

test('free legs never add to the spend the budget counts', async (t) => {
  const db = freshDb();
  const settings = settingsFor(db, { ai: { cacheResponses: false } });
  t.mock.method(globalThis, 'fetch', routedFetch([['openrouter.ai', ok()]]));
  for (let i = 0; i < 3; i += 1) await structuredCall(args(db, settings, fakeSecrets(['openrouter_api_key']), { user: `usr ${i}` }));
  assert.equal(spendSummary(db, settings.publishing.timezone).today, 0);
  assert.equal(db.get("SELECT COUNT(*) AS n FROM cost_ledger WHERE provider = 'openrouter'").n, 3);
});

test('keys echoed back by failing providers never reach the final error', async (t) => {
  const db = freshDb();
  const settings = settingsFor(db, PRIMARY);
  const echo = (key) => () => json(500, { error: { message: `upstream rejected ${key}` } });
  t.mock.method(globalThis, 'fetch', routedFetch([
    ['127.0.0.1:9971', noCredit],
    ['generativelanguage.googleapis.com', echo(KEYS.gemini_api_key)],
    ['openrouter.ai', echo(KEYS.openrouter_api_key)],
  ]));
  await assert.rejects(structuredCall(args(db, settings, fakeSecrets(['openai_api_key', 'gemini_api_key', 'openrouter_api_key']))), (err) => {
    const text = `${err.message} ${err.hint ?? ''} ${JSON.stringify(err.details ?? {})}`;
    for (const key of Object.values(KEYS)) assert.ok(!text.includes(key), `a key leaked: ${text.slice(0, 200)}`);
    assert.match(err.message, /openrouter/);
    return true;
  });
});

test('saving a new key closes that leg\'s circuit only, so it is asked again at once', () => {
  for (let i = 0; i < 3; i += 1) { recordFailure('openrouter'); recordFailure('gemini'); }
  assert.equal(circuitStatus('openrouter'), 'open');
  forgetLegFailures('openrouter_api_key');
  assert.equal(circuitStatus('openrouter'), 'closed');
  assert.equal(circuitStatus('gemini'), 'open', 'another leg keeps its state');
  forgetLegFailures('elevenlabs_api_key'); // not an AI leg: nothing happens
});
