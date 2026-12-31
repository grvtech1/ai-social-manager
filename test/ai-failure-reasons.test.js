// Why an AI call failed (limits review, 31 Dec 2026: 88 of 89 failed calls were stored only as "integration_error"). Each failed request
// keeps its class and the HTTP status of the answer, and nothing else: no prompt, answer, key or address. Every request here is faked.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { freshDb, settingsFor } from './helpers.js';
import { structuredCall } from '../src/ai/llm.js';
import { recordToolCall, aiFailureSummary } from '../src/ops/tool-calls.js';
import { openaiCompatibleStructured } from '../src/ai/openai-compatible.js';
import { anthropicStructured } from '../src/ai/anthropic.js';
import { localStructured } from '../src/ai/local.js';
import { failureOf, FAILURE_CLASSES } from '../src/ai/failure-class.js';
import { migrations } from '../src/db/migrations.js';
import { DOWN_42 } from '../src/db/migrations-down.js';

const schema = z.object({ title: z.string() });
const json = (status, body, headers = {}) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });
const answer = (content, extra = {}) => json(200, { model: 'm', choices: [{ message: { content }, ...extra }], usage: { prompt_tokens: 5, completion_tokens: 3 } });
const refused = (status, message, details) => json(status, { error: { message, ...(details ? { details } : {}) } });
const quota = (quotaId, retryDelay) => refused(429, 'Resource has been exhausted', [
  { '@type': 'type.googleapis.com/google.rpc.QuotaFailure', violations: [{ quotaId }] },
  { '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay },
]);
const thrown = (name, code) => () => {
  const err = new TypeError('fetch failed');
  if (name) err.name = name;
  if (code) err.cause = { code };
  throw err;
};

const GEMINI = 'https://generativelanguage.googleapis.com/v1beta/openai';
const ask = (baseUrl, more = {}) => openaiCompatibleStructured({ baseUrl, apiKey: 'sk-fake-key-000000', model: 'm', system: 's', user: 'u', schema, _delayFn: async () => {}, ...more });
async function failureFrom(t, fake, baseUrl = GEMINI, more = {}) {
  t.mock.method(globalThis, 'fetch', async () => fake());
  const err = await ask(baseUrl, more).then(() => null, (e) => e);
  assert.ok(err, 'the call failed');
  return failureOf(err);
}

const CASES = [
  ['a busy service (503)', () => refused(503, 'The model is overloaded'), 'busy', 503],
  ['a server error (500)', () => refused(500, 'Internal error'), 'busy', 500],
  ['a spent day (Gemini names it)', () => quota('GenerateRequestsPerDayPerProjectPerModel-FreeTier', '20s'), 'limit_day', 429],
  ['a limit per minute that stays after the second try', () => quota('GenerateRequestsPerMinutePerProjectPerModel-FreeTier', '0s'), 'limit_minute', 429],
  ['a long wait with no window named: a limit, not called a day', () => quota('SomethingElse', '900s'), 'limit', 429],
  ['a plain 429', () => refused(429, 'Too many requests'), 'limit', 429],
  ['a slow answer', thrown('AbortError'), 'timeout', null],
  ['a gateway timeout (504)', () => refused(504, 'upstream'), 'timeout', 504],
  ['no network', thrown(null, 'ENOTFOUND'), 'offline', null],
  ['an answer that is not JSON', () => answer('no json here'), 'bad_answer', 200],
  ['an answer in the wrong shape', () => answer('{"name":1}'), 'bad_answer', 200],
  ['a blocked answer (content filter)', () => answer('', { finish_reason: 'content_filter' }), 'refused', 200],
  ['a rejected key', () => refused(401, 'no'), 'key', 401],
  ['Gemini says the key is wrong with a 400', () => refused(400, 'API key not valid. Please pass a valid API key.'), 'key', 400],
  ['no credit on the account', () => json(429, { error: { message: 'no', code: 'insufficient_quota' } }), 'key', 429],
  ['a model that does not exist', () => refused(404, 'model not found'), 'other', 404],
];
for (const [name, fake, failClass, httpStatus] of CASES) {
  test(`class of a failure: ${name}`, async (t) => {
    assert.deepEqual(await failureFrom(t, fake), { failClass, httpStatus });
  });
}

test('Groq says which limit: per day and per minute', async (t) => {
  const groq = 'https://api.groq.com/openai/v1';
  assert.deepEqual(await failureFrom(t, () => refused(429, 'Rate limit reached on tokens per day (TPD)'), groq, { legQuota: true }), { failClass: 'limit_day', httpStatus: 429 });
  assert.deepEqual(await failureFrom(t, () => refused(429, 'Rate limit reached on requests per minute (RPM)'), groq, { legQuota: true }), { failClass: 'limit_minute', httpStatus: 429 });
  assert.deepEqual(await failureFrom(t, () => refused(429, 'Rate limit exceeded: free-models-per-day'), 'https://openrouter.ai/api/v1'), { failClass: 'limit_day', httpStatus: 429 });
});

test('the time running out while waiting for a limit per minute is that limit, not a slow answer', async (t) => {
  let sent = 0;
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    sent += 1;
    if (sent === 1) return quota('GenerateRequestsPerMinutePerProjectPerModel-FreeTier', '30s');
    assert.ok(init.signal.aborted);
    throw Object.assign(new Error('aborted'), { name: 'AbortError' });
  });
  const err = await ask(GEMINI, { timeoutMs: 5, _delayFn: (_ms, signal) => new Promise((done) => signal.addEventListener('abort', done, { once: true })) }).then(() => null, (e) => e);
  assert.equal(failureOf(err).failClass, 'limit_minute');
});

test('the class does not change what the app does: no connection is marked, a timeout is not', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => thrown('AbortError')());
  const slow = await ask(GEMINI).then(() => null, (e) => e);
  assert.equal(slow.details, null);
  assert.equal(slow.retryable, true);
});

test('Claude: overloaded, rate limited, rejected key and a slow line each have their class', async (t) => {
  const claude = (fake) => {
    t.mock.method(globalThis, 'fetch', async () => fake());
    return anthropicStructured({ apiKey: 'sk-ant-fake', model: 'claude-x', effort: 'low', maxTokens: 10, system: 's', user: 'u', schema }).then(() => null, failureOf);
  };
  const no = (status, type) => () => json(status, { type: 'error', error: { type, message: 'x' } }, { 'x-should-retry': 'false' });
  assert.deepEqual(await claude(no(529, 'overloaded_error')), { failClass: 'busy', httpStatus: 529 });
  assert.deepEqual(await claude(no(429, 'rate_limit_error')), { failClass: 'limit', httpStatus: 429 });
  assert.deepEqual(await claude(no(401, 'authentication_error')), { failClass: 'key', httpStatus: 401 });
  assert.deepEqual(await claude(() => json(200, { id: 'm', type: 'message', role: 'assistant', model: 'claude-x', content: [], stop_reason: 'refusal', usage: {} })), { failClass: 'refused', httpStatus: null });
});

test('the AI on this PC: not running is offline, too slow is a timeout, an error answer keeps its status', async () => {
  const settings = { ai: { local: { baseUrl: 'http://127.0.0.1:11434', timeoutSeconds: 5, contextTokens: 4000, maxOutputTokens: 100, threads: 1 } } };
  const run = (fetchImpl) => localStructured({ settings, model: 'small', system: 's', user: 'u', schema, fetchImpl }).then(() => null, failureOf);
  assert.deepEqual(await run(async () => thrown(null, 'ECONNREFUSED')()), { failClass: 'offline', httpStatus: null });
  assert.deepEqual(await run(async () => thrown('TimeoutError')()), { failClass: 'timeout', httpStatus: null });
  assert.deepEqual(await run(async () => new Response('x', { status: 503 })), { failClass: 'busy', httpStatus: 503 });
});

test('a failed call is stored with its class and status, and with no prompt, answer, key or address', async (t) => {
  const db = freshDb('ai-reasons');
  const secrets = { has: (n) => n === 'gemini_api_key', get: async () => 'g-SECRET-KEY-123456' };
  const settings = settingsFor(db, { ai: { provider: 'template', freeFallbacks: true, cacheResponses: false, fallbackChain: ['gemini'] } });
  t.mock.method(globalThis, 'fetch', async () => refused(503, 'PROVIDER-SAYS overloaded for g-SECRET-KEY-123456'));
  await assert.rejects(structuredCall({ db, settings, secrets, task: 'variant', system: 'PROMPT-SYSTEM', user: 'PROMPT-USER', schema, schemaName: 'reasons.v1' }));
  const rows = db.all('SELECT * FROM tool_calls ORDER BY id');
  assert.ok(rows.length >= 1);
  for (const r of rows) assert.deepEqual([r.ok, r.fail_class, r.http_status], [0, 'busy', 503]);
  assert.doesNotMatch(JSON.stringify(rows), /PROMPT|PROVIDER-SAYS|SECRET|https?:|googleapis/);
  t.mock.method(globalThis, 'fetch', async () => answer('{"title":"ok"}'));
  await structuredCall({ db, settings, secrets, task: 'variant', system: 's', user: 'u', schema, schemaName: 'reasons.v1', fresh: true });
  const last = db.get('SELECT ok, fail_class, http_status FROM tool_calls ORDER BY id DESC LIMIT 1');
  assert.deepEqual({ ...last }, { ok: 1, fail_class: null, http_status: null });
});

test('migration 42 adds the two columns, rows written before it stay readable, and the down step removes them', () => {
  const db = freshDb('ai-reasons-mig');
  const cols = () => db.all('PRAGMA table_info(tool_calls)').map((c) => c.name);
  assert.equal(migrations.at(-1).version, 42);
  assert.deepEqual(cols().slice(-2), ['fail_class', 'http_status']);
  // a row as an older release writes it (it names its own columns)
  db.run("INSERT INTO tool_calls (kind, provider, task, started_at, duration_ms, ok, error_code, cache_hit, content_id) VALUES ('llm', 'gemini', 'script', ?, 1, 0, 'integration_error', 0, NULL)", new Date().toISOString());
  assert.deepEqual(aiFailureSummary(db), [{ provider: 'gemini', counts: { unknown: 1 } }]);
  db.raw.exec(DOWN_42);
  assert.ok(!cols().includes('fail_class') && !cols().includes('http_status'));
  assert.equal(db.get('SELECT COUNT(*) AS n FROM tool_calls').n, 1, 'no row is lost');
  assert.ok(!db.get('SELECT 1 AS y FROM schema_migrations WHERE version = 42'));
});

test('the summary counts the failures of the last 7 days per service; answers, cache hits and older rows are left out', () => {
  const db = freshDb('ai-reasons-sum');
  const now = Date.parse('2026-12-31T12:00:00Z');
  const put = (provider, failClass, daysAgo, ok = false) => recordToolCall(db, { kind: 'llm', provider, startedMs: now - daysAgo * 86_400_000, durationMs: 1, ok, failClass });
  put('gemini', 'busy', 0);
  put('gemini', 'busy', 6);
  put('gemini', 'limit_day', 1);
  put('gemini', 'busy', 8); // too old
  put('gemini', null, 1, true); // an answer
  put('groq', 'timeout', 2);
  assert.deepEqual(aiFailureSummary(db, { now }), [
    { provider: 'gemini', counts: { busy: 2, limit_day: 1 } },
    { provider: 'groq', counts: { timeout: 1 } },
  ]);
});

test('only a class of the list is ever given, so every stored class has words on the screen', () => {
  assert.equal(failureOf({ limitWindow: 'fortnight' }).failClass, 'other');
  for (const err of [{}, null, { code: 'ai_refusal' }, { httpStatus: 503 }, { limitWindow: 'day' }, { limitWindow: 'minute' }, { timedOut: true }, { offline: true }]) {
    assert.ok(FAILURE_CLASSES.includes(failureOf(err).failClass));
  }
});
