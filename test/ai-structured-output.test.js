// openaiCompatibleStructured with the JSON repair step, the jsonMode switch, the per-call timeout and key redaction.
// fetch is mocked: no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { openaiCompatibleStructured } from '../src/ai/openai-compatible.js';

const schema = z.object({ title: z.string(), score: z.number() });
const KEY = 'sk-or-v1-0123456789abcdef0123456789abcdef';
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const answer = (content) => json(200, { model: 'm-x', choices: [{ message: { content } }], usage: { prompt_tokens: 10, completion_tokens: 20 } });
const call = (over = {}) => openaiCompatibleStructured({
  baseUrl: 'https://openrouter.ai/api/v1', apiKey: KEY, model: 'google/gemma-4-31b-it:free', system: 'sys', user: 'usr', schema, ...over,
});

test('a fenced answer with prose and a trailing comma is repaired and validated', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => answer('Here you go:\n```json\n{"title":"ok","score":4,}\n```'));
  const res = await call();
  assert.deepEqual(res.data, { title: 'ok', score: 4 });
  assert.deepEqual(res.usage, { inputTokens: 10, outputTokens: 20 });
});

test('braces in prose before the object no longer break the answer', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => answer('Fill {title} and {score}: {"title":"real","score":1}'));
  assert.deepEqual((await call()).data, { title: 'real', score: 1 });
});

test('an answer with no JSON is ai_bad_output (retryable) and keeps the billed usage', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => answer('Sorry, I cannot help with that.'));
  await assert.rejects(call(), (err) => {
    assert.equal(err.code, 'ai_bad_output');
    assert.equal(err.retryable, true);
    assert.deepEqual(err.usage, { inputTokens: 10, outputTokens: 20 });
    return true;
  });
});

test('a schema mismatch keeps the existing contract: ai_bad_output, retryable, usage attached', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => answer('{"title":"ok","score":"high"}'));
  await assert.rejects(call(), (err) => {
    assert.equal(err.code, 'ai_bad_output');
    assert.equal(err.retryable, true);
    assert.match(err.message, /score/);
    assert.ok(err.usage);
    return true;
  });
});

test('jsonMode (default) sends response_format json_object; jsonMode false sends none', async (t) => {
  const bodies = [];
  t.mock.method(globalThis, 'fetch', async (_url, opts) => { bodies.push(JSON.parse(opts.body)); return answer('{"title":"a","score":1}'); });
  await call();
  await call({ jsonMode: false });
  assert.deepEqual(bodies[0].response_format, { type: 'json_object' });
  assert.equal(Object.hasOwn(bodies[1], 'response_format'), false);
  assert.match(bodies[1].messages[0].content, /JSON Schema/, 'the schema is still in the prompt');
});

test('the per-call timeout stops a provider that never answers', async (t) => {
  t.mock.method(globalThis, 'fetch', (_url, opts) => new Promise((_, reject) => {
    opts.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })), { once: true });
  }));
  const started = Date.now();
  await assert.rejects(call({ timeoutMs: 60 }), (err) => {
    assert.equal(err.code, 'integration_error');
    assert.equal(err.retryable, true);
    assert.match(err.message, /timeout/);
    return true;
  });
  assert.ok(Date.now() - started < 5_000);
});

test('the key never appears in an error, even when the provider echoes it whole or in part', async (t) => {
  const echoes = [
    json(400, { error: { message: `Invalid request for key ${KEY}` } }),
    json(500, { error: { message: `upstream failed for ${KEY.slice(0, 20)}...${KEY.slice(-4)}` } }),
    json(429, { error: { message: `Rate limit exceeded for sk-or-v1-${'f'.repeat(64)}` } }),
  ];
  for (const resp of echoes) {
    t.mock.method(globalThis, 'fetch', async () => resp);
    await assert.rejects(call(), (err) => {
      assert.ok(!err.message.includes(KEY), err.message);
      assert.ok(!err.message.includes(KEY.slice(0, 20)), err.message);
      assert.ok(!/sk-or-v1-f{10}/.test(err.message), err.message);
      return true;
    });
    t.mock.restoreAll();
  }
});
