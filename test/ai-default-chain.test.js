// 11 Nov 2026: with the order gemini -> openrouter -> groq -> cloudflare (set in Settings -> AI), a script whose Gemini and
// OpenRouter calls time out reaches Groq. The shipped default stays opt-in (4 Nov decision); only the stored order changes.
// The privacy rule is unchanged: Groq and Cloudflare are public-only. fetch is mocked: NO network, no real key.
import test from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { freshDb, settingsFor } from './helpers.js';
import { structuredCall } from '../src/ai/llm.js';
import { resetAllCircuits } from '../src/ai/circuit-breaker.js';
import { clearProviderHealth } from '../src/ai/provider-health.js';
import { busy, ok, routedFetch, fakeSecrets } from './ai-leg-helpers.js';

const schema = z.object({ title: z.string() });
const ORDER = ['gemini', 'openrouter', 'groq', 'cloudflare'];
const KEYS_SET = ['gemini_api_key', 'openrouter_api_key', 'groq_api_key'];
const call = (db, secrets, over = {}) => {
  const base = settingsFor(db, { ai: { cacheResponses: false, fallbackChain: ORDER } });
  const settings = { ...base, ai: { ...base.ai, taskProviders: {} } };
  return structuredCall({ db, secrets, settings, task: 'script', privacyClass: 'public', system: 'sys', user: 'usr', schema, schemaName: 'default.chain.test.v1', ...over });
};

test.beforeEach(() => { resetAllCircuits(); clearProviderHealth(); });

test('public call: Gemini busy and OpenRouter busy -> Groq answers, Gemini is tried first', async (t) => {
  const db = freshDb();
  const fetch = routedFetch([['generativelanguage.googleapis.com', busy], ['openrouter.ai', busy], ['api.groq.com', ok('openai/gpt-oss-120b')]]);
  t.mock.method(globalThis, 'fetch', fetch);
  const res = await call(db, fakeSecrets(KEYS_SET));
  assert.equal(res.provider, 'groq');
  const hosts = fetch.requests.map((r) => r.host);
  assert.ok(hosts.indexOf('generativelanguage.googleapis.com') < hosts.indexOf('api.groq.com'), 'Gemini is tried before Groq');
});

test('the Gemini leg tries exactly one model (3.8 Flash) before the next provider', async (t) => {
  const db = freshDb();
  const fetch = routedFetch([['generativelanguage.googleapis.com', busy], ['openrouter.ai', busy], ['api.groq.com', ok('openai/gpt-oss-120b')]]);
  t.mock.method(globalThis, 'fetch', fetch);
  await call(db, fakeSecrets(KEYS_SET));
  const geminiModels = fetch.requests.filter((r) => r.host === 'generativelanguage.googleapis.com').map((r) => r.body.model);
  assert.deepEqual(geminiModels, ['gemini-3.8-flash']);
});

test('private call: Groq and Cloudflare are never contacted', async (t) => {
  const db = freshDb();
  const fetch = routedFetch([['generativelanguage.googleapis.com', busy], ['openrouter.ai', busy], ['api.groq.com', ok()], ['api.cloudflare.com', ok()]]);
  t.mock.method(globalThis, 'fetch', fetch);
  await assert.rejects(call(db, fakeSecrets([...KEYS_SET, 'cloudflare_api_token', 'cloudflare_account_id']), { privacyClass: 'private' }));
  const hosts = new Set(fetch.requests.map((r) => r.host));
  assert.ok(!hosts.has('api.groq.com') && !hosts.has('api.cloudflare.com'), 'a private call never reaches a public-only leg');
});

test('a leg whose key is missing is skipped without contacting it', async (t) => {
  const db = freshDb();
  const fetch = routedFetch([['generativelanguage.googleapis.com', busy], ['openrouter.ai', busy]]);
  t.mock.method(globalThis, 'fetch', fetch);
  await assert.rejects(call(db, fakeSecrets(['gemini_api_key', 'openrouter_api_key'])));
  assert.ok(!fetch.requests.some((r) => r.host === 'api.groq.com' || r.host === 'api.cloudflare.com'));
});
