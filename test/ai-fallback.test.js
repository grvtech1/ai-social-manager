// Free-fallback chain: when the primary provider has no credit / is rate-limited, the call is
// retried on the stored free fallback(s) (Gemini, GitHub Models). No network calls are made.
import test from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { freshDb, settingsFor } from './helpers.js';
import { structuredCall, aiConfigured } from '../src/ai/llm.js';

const schema = z.object({ title: z.string() });

// ── Fake HTTP helpers ────────────────────────────────────────────────────────

const json = (status, body, hdrs = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...hdrs } });

const goodResp = () =>
  json(200, { model: 'gemini-fallback', choices: [{ message: { content: '{"title":"ok"}' } }], usage: { prompt_tokens: 5, completion_tokens: 3 } });

const noCredit = () =>
  json(429, { error: { message: 'quota exceeded', type: 'insufficient_quota', code: 'insufficient_quota' } });

const rateLimited = () =>
  json(429, { error: { message: 'Rate limit reached', code: 'rate_limit_exceeded' } });

// Route fetch calls by URL substring; captures all requests.
function makeFetch(routes) {
  const captured = [];
  const fn = async (url, opts) => {
    captured.push({ url, auth: opts?.headers?.Authorization ?? opts?.headers?.get?.('Authorization') ?? null });
    for (const [pat, respFn] of routes) {
      if (url.includes(pat)) return respFn();
    }
    throw new Error(`Unexpected fetch URL: ${url}`);
  };
  fn.captured = captured;
  return fn;
}

// ── Secrets mock ─────────────────────────────────────────────────────────────

function mockSecrets(have = {}) {
  return {
    has(name) { return Object.hasOwn(have, name); },
    async get(name) { return have[name] ?? null; },
  };
}

// ── Settings helpers ─────────────────────────────────────────────────────────

// Using a localhost URL so llmRates skips the "prices not set" check (local servers have $0 cost).
// The mock intercepts the HTTP call; the localhost port is never actually connected to.
const PRIMARY_URL = 'http://127.0.0.1:9977/v1';
const OPENAI_PRIMARY = {
  ai: {
    provider: 'openai_compatible',
    openaiCompatible: { label: 'test', baseUrl: PRIMARY_URL, model: 'test-model', inputPerMTok: 0, outputPerMTok: 0 },
    cacheResponses: false,
    freeFallbacks: true,
  },
};

const callArgs = (db, settings, secrets) => ({
  db, secrets, settings, task: 'script', system: 'sys', user: 'usr', schema, schemaName: 'fallback.test.v1',
});

// ── Tests ────────────────────────────────────────────────────────────────────

test('primary 402 no-credit → Gemini answers; provider/model in result reflect Gemini, cost 0', async (t) => {
  const db = freshDb();
  const settings = settingsFor(db, OPENAI_PRIMARY);
  const secrets = mockSecrets({ openai_api_key: 'sk-primary', gemini_api_key: 'gemini-key' });

  const fetch = makeFetch([
    ['127.0.0.1:9977', noCredit],
    ['generativelanguage.googleapis.com', goodResp],
  ]);
  t.mock.method(globalThis, 'fetch', fetch);

  const res = await structuredCall(callArgs(db, settings, secrets));

  assert.equal(res.provider, 'gemini', 'answering provider is gemini');
  assert.match(res.model, /gemini/i, 'model reflects gemini');
  assert.equal(res.usd, 0, 'cost is 0 for free provider');
  assert.deepEqual(res.data, { title: 'ok' });
  assert.equal(res.cached, false);

  // Verify Gemini was called with the Gemini key, not the primary key
  const geminiCalls = fetch.captured.filter((c) => c.url.includes('generativelanguage'));
  assert.equal(geminiCalls.length, 1, 'Gemini endpoint called once');
  assert.match(geminiCalls[0].auth, /gemini-key/, 'Gemini request carries the Gemini key');
  assert.doesNotMatch(geminiCalls[0].auth ?? '', /sk-primary/, 'primary key not sent to Gemini');
});

test('primary rate-limited → falls back to Gemini', async (t) => {
  const db = freshDb();
  const settings = settingsFor(db, OPENAI_PRIMARY);
  const secrets = mockSecrets({ openai_api_key: 'sk-primary', gemini_api_key: 'gemini-key' });

  t.mock.method(globalThis, 'fetch', makeFetch([
    ['127.0.0.1:9977', rateLimited],
    ['generativelanguage.googleapis.com', goodResp],
  ]));

  const res = await structuredCall(callArgs(db, settings, secrets));
  assert.equal(res.provider, 'gemini');
  assert.equal(res.usd, 0);
});

test('no fallback secrets → original no-credit error rethrown unchanged', async (t) => {
  const db = freshDb();
  const settings = settingsFor(db, OPENAI_PRIMARY);
  // No gemini, no github secrets
  const secrets = mockSecrets({ openai_api_key: 'sk-primary' });

  t.mock.method(globalThis, 'fetch', makeFetch([
    ['127.0.0.1:9977', noCredit],
  ]));

  await assert.rejects(
    () => structuredCall(callArgs(db, settings, secrets)),
    (err) => {
      assert.equal(err.code, 'ai_no_credit', 'original error code preserved');
      assert.ok(!err.retryable, 'original not-retryable flag preserved');
      return true;
    }
  );
});

test('provider template + Gemini secret stored → Gemini used directly', async (t) => {
  const db = freshDb();
  // provider stays 'template' (the default)
  const settings = settingsFor(db, { ai: { cacheResponses: false, freeFallbacks: true } });
  const secrets = mockSecrets({ gemini_api_key: 'gemini-key' });

  t.mock.method(globalThis, 'fetch', makeFetch([
    ['generativelanguage.googleapis.com', goodResp],
  ]));

  const res = await structuredCall(callArgs(db, settings, secrets));
  assert.equal(res.provider, 'gemini');
  assert.equal(res.usd, 0);
});

test('freeFallbacks:false → original error rethrown, Gemini never called', async (t) => {
  const db = freshDb();
  const settings = settingsFor(db, {
    ai: { ...OPENAI_PRIMARY.ai, freeFallbacks: false },
  });
  const secrets = mockSecrets({ openai_api_key: 'sk-primary', gemini_api_key: 'gemini-key' });

  const fetch = makeFetch([
    ['127.0.0.1:9977', noCredit],
  ]);
  t.mock.method(globalThis, 'fetch', fetch);

  await assert.rejects(
    () => structuredCall(callArgs(db, settings, secrets)),
    (err) => { assert.equal(err.code, 'ai_no_credit'); return true; }
  );
  const geminiCalls = fetch.captured.filter((c) => c.url.includes('generativelanguage'));
  assert.equal(geminiCalls.length, 0, 'Gemini not called when fallbacks disabled');
});

test('aiConfigured: template provider + gemini secret → true', () => {
  const db = freshDb();
  const settings = settingsFor(db, { ai: { freeFallbacks: true } });
  assert.equal(settings.ai.provider, 'template');
  const secrets = mockSecrets({ gemini_api_key: 'gemini-key' });
  assert.equal(aiConfigured(settings, secrets), true);
});

test('aiConfigured: template provider + no secrets → false', () => {
  const db = freshDb();
  const settings = settingsFor(db);
  assert.equal(aiConfigured(settings, mockSecrets()), false);
  assert.equal(aiConfigured(settings), false, 'backward-compatible without secrets arg');
});

test('aiConfigured: configured primary → true regardless of secrets', () => {
  const db = freshDb();
  const settings = settingsFor(db, { ai: { provider: 'anthropic' } });
  assert.equal(aiConfigured(settings), true);
  assert.equal(aiConfigured(settings, mockSecrets()), true);
});
