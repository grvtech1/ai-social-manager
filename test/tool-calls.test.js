// Step 0 (v3 plan): tool_calls telemetry. One row per AI provider request (ok or its error code), cache hits marked;
// recording never throws into the AI call. No network: fetch is mocked.
import test from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { freshDb, settingsFor } from './helpers.js';
import { structuredCall, recorded } from '../src/ai/llm.js';
import { recordToolCall } from '../src/ops/tool-calls.js';

const schema = z.object({ title: z.string() });
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const good = () => json(200, { model: 'gemini-x', choices: [{ message: { content: '{"title":"ok"}' } }], usage: { prompt_tokens: 5, completion_tokens: 3 } });
const badKey = () => json(401, { error: { message: 'API key not valid' } });
const noCredit = () => json(429, { error: { message: 'quota exceeded', type: 'insufficient_quota', code: 'insufficient_quota' } });

function routes(map) {
  return async (url) => {
    for (const [pat, fn] of map) if (String(url).includes(pat)) return fn();
    throw new Error(`Unexpected fetch URL: ${url}`);
  };
}
const secrets = (have) => ({ has: (n) => Object.hasOwn(have, n), get: async (n) => have[n] ?? null });
const FREE_ONLY = { ai: { provider: 'template', freeFallbacks: true, cacheResponses: false } };
const call = (db, settings, extra = {}) => ({ db, settings, secrets: secrets({ gemini_api_key: 'g-key' }), task: 'variant', system: 's', user: 'u', schema, schemaName: 'toolcalls.test.v1', contentId: 'cnt_1', ...extra });
const rows = (db) => db.all('SELECT kind, provider, task, started_at, duration_ms, ok, error_code, cache_hit, content_id FROM tool_calls ORDER BY id');

test('migration 33 creates tool_calls with its columns and the (kind, started_at) index', () => {
  const db = freshDb('tool-calls');
  const cols = db.all('PRAGMA table_info(tool_calls)').map((c) => c.name);
  assert.deepEqual(cols, ['id', 'kind', 'provider', 'task', 'started_at', 'duration_ms', 'ok', 'error_code', 'cache_hit', 'content_id', 'fail_class', 'http_status']); // the last two: v42
  const idx = db.all('PRAGMA index_list(tool_calls)').map((i) => i.name);
  assert.ok(idx.includes('idx_tool_calls_kind_started'));
  assert.deepEqual(db.all("PRAGMA index_info('idx_tool_calls_kind_started')").map((c) => c.name), ['kind', 'started_at']);
  assert.ok(db.get('SELECT 1 AS y FROM schema_migrations WHERE version = 33'));
});

test('a successful free leg writes one ok row', async (t) => {
  const db = freshDb('tool-calls');
  t.mock.method(globalThis, 'fetch', routes([['generativelanguage.googleapis.com', good]]));
  await structuredCall(call(db, settingsFor(db, FREE_ONLY)));
  const r = rows(db);
  assert.equal(r.length, 1);
  assert.equal(r[0].kind, 'llm');
  assert.equal(r[0].provider, 'gemini');
  assert.equal(r[0].task, 'variant');
  assert.equal(r[0].ok, 1);
  assert.equal(r[0].error_code, null);
  assert.equal(r[0].cache_hit, 0);
  assert.equal(r[0].content_id, 'cnt_1');
  assert.ok(r[0].duration_ms >= 0 && Number.isFinite(Date.parse(r[0].started_at)));
});

test('a failed free leg writes a row with ok 0 and the error code; the call still fails', async (t) => {
  const db = freshDb('tool-calls');
  t.mock.method(globalThis, 'fetch', routes([['generativelanguage.googleapis.com', badKey]]));
  await assert.rejects(structuredCall(call(db, settingsFor(db, FREE_ONLY))));
  const r = rows(db);
  assert.ok(r.length >= 1);
  assert.ok(r.every((x) => x.provider === 'gemini' && x.ok === 0 && typeof x.error_code === 'string' && x.error_code.length > 0));
});

test('the main AI request is recorded too: its failure, then the free leg that answered', async (t) => {
  const db = freshDb('tool-calls');
  const settings = settingsFor(db, { ai: { provider: 'openai_compatible', openaiCompatible: { label: 't', baseUrl: 'http://127.0.0.1:9977/v1', model: 'm', inputPerMTok: 0, outputPerMTok: 0 }, cacheResponses: false, freeFallbacks: true } });
  t.mock.method(globalThis, 'fetch', routes([['127.0.0.1:9977', noCredit], ['generativelanguage.googleapis.com', good]]));
  await structuredCall(call(db, settings, { secrets: secrets({ openai_api_key: 'sk', gemini_api_key: 'g-key' }) }));
  assert.deepEqual(rows(db).map((x) => [x.provider, x.ok, x.error_code]), [['openai_compatible', 0, 'ai_no_credit'], ['gemini', 1, null]]);
});

test('a cached answer is recorded as a cache hit', async (t) => {
  const db = freshDb('tool-calls');
  const settings = settingsFor(db, { ai: { ...FREE_ONLY.ai, cacheResponses: true } });
  t.mock.method(globalThis, 'fetch', routes([['generativelanguage.googleapis.com', good]]));
  await structuredCall(call(db, settings));
  await structuredCall(call(db, settings));
  assert.deepEqual(rows(db).map((x) => [x.provider, x.ok, x.cache_hit]), [['gemini', 1, 0], ['gemini', 1, 1]]);
});

test('recording never throws into the AI call (table gone, no db, bad clock)', async (t) => {
  const db = freshDb('tool-calls');
  db.raw.exec('DROP TABLE tool_calls');
  t.mock.method(globalThis, 'fetch', routes([['generativelanguage.googleapis.com', good]]));
  const warned = [];
  t.mock.method(process.stderr, 'write', (m) => { warned.push(String(m)); return true; }); // the app logger writes warnings to stderr
  const res = await structuredCall(call(db, settingsFor(db, FREE_ONLY)));
  assert.deepEqual(res.data, { title: 'ok' });
  assert.ok(warned.some((m) => /tool_calls/.test(m)), 'the failure is logged');
  assert.doesNotThrow(() => recordToolCall(null, { kind: 'llm', provider: 'x', startedMs: 0, durationMs: 1, ok: true }));
  assert.doesNotThrow(() => recordToolCall(freshDb('tool-calls'), { kind: 'llm', provider: 'x', startedMs: Number.NaN, durationMs: 1, ok: true }));
});

test('telemetry cannot replace the provider error or result: a throwing clock changes nothing the caller sees', async () => {
  const db = freshDb('tool-calls');
  const badClock = () => { throw new Error('clock broke'); };
  const providerError = Object.assign(new Error('provider said no'), { code: 'ai_unavailable' });
  await assert.rejects(
    recorded({ db, now: badClock, task: 'variant' }, 'gemini', async () => { throw providerError; }),
    (err) => err === providerError,
  );
  assert.equal(await recorded({ db, now: badClock, task: 'variant' }, 'gemini', async () => 'answer'), 'answer');
});
