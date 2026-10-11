// The OpenAI-compatible adapter must say WHY a provider refused (11 Oct: every script job failed with a
// bare "Provider returned HTTP 429", retried for nothing, and the creator only saw "error"). All HTTP is fake.
import test from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { openaiCompatibleStructured } from '../src/ai/openai-compatible.js';

const schema = z.object({ title: z.string() });
const call = () => openaiCompatibleStructured({ baseUrl: 'https://api.example.test/v1', apiKey: 'sk-test', model: 'm', system: 's', user: 'u', schema });
const json = (status, body, headers = {}) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });

test('no credit left (insufficient_quota) is not retried and says what to do', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => json(429, { error: { message: 'You exceeded your current quota, please check your plan and billing details.', type: 'insufficient_quota', code: 'insufficient_quota' } }));
  await assert.rejects(call, (err) => {
    assert.equal(err.retryable, false);
    assert.equal(err.code, 'ai_no_credit');
    assert.match(err.message, /no credit|quota/i);
    assert.match(err.hint, /free/i);
    assert.match(err.hint, /Setup/);
    return true;
  });
});

test('a rate limit is retried, after the provider\'s Retry-After when it sends one', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => json(429, { error: { message: 'Rate limit reached for gpt-4.1-mini on requests per min (RPM): Limit 3.', type: 'requests', code: 'rate_limit_exceeded' } }, { 'Retry-After': '20' }));
  await assert.rejects(call, (err) => {
    assert.equal(err.retryable, true);
    assert.equal(err.code, 'ai_rate_limited');
    assert.match(err.message, /rate limit/i);
    assert.equal(err.details?.retryAfterSec, 20);
    return true;
  });
});

test('an absurd Retry-After never parks or breaks the queue: capped at an hour, junk ignored', async (t) => {
  // security review 11 Oct: "Retry-After: Infinity" made the queue throw RangeError (invalid date) and stop the worker
  for (const [header, expected] of [['Infinity', null], ['1e13', 3600], ['-5', null], ['soon', null], ['90', 90]]) {
    t.mock.method(globalThis, 'fetch', async () => json(429, { error: { message: 'Rate limit reached', code: 'rate_limit_exceeded' } }, { 'Retry-After': header }));
    await assert.rejects(call, (err) => {
      assert.equal(err.details?.retryAfterSec, expected, `Retry-After: ${header}`);
      return true;
    });
    t.mock.restoreAll();
  }
});

test('a 429 without a readable body is still a retryable integration error', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => new Response('Too Many Requests', { status: 429 }));
  await assert.rejects(call, (err) => {
    assert.equal(err.retryable, true);
    assert.match(err.message, /429/);
    return true;
  });
});

test('the provider\'s own words are kept (without the key) for other refusals', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => json(400, { error: { message: 'Invalid model name sk-test', type: 'invalid_request_error' } }));
  await assert.rejects(call, (err) => {
    assert.equal(err.retryable, false);
    assert.match(err.message, /Invalid model name/);
    assert.doesNotMatch(err.message, /sk-test/);
    return true;
  });
});

test('a server error stays retryable', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => json(503, { error: { message: 'overloaded' } }));
  await assert.rejects(call, (err) => { assert.equal(err.retryable, true); return true; });
});

test('a good answer is parsed as before', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => json(200, { model: 'm-2026', choices: [{ message: { content: '{"title":"Hello"}' } }], usage: { prompt_tokens: 10, completion_tokens: 5 } }));
  const r = await call();
  assert.deepEqual(r.data, { title: 'Hello' });
  assert.equal(r.model, 'm-2026');
  assert.deepEqual(r.usage, { inputTokens: 10, outputTokens: 5 });
});
