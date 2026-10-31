// Per-task provider choice (Settings → AI → taskProviders). fetch is mocked: no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { freshDb, settingsFor } from './helpers.js';
import { structuredCall } from '../src/ai/llm.js';
import { resetAllCircuits } from '../src/ai/circuit-breaker.js';
import { ok, busy, noCredit, json, routedFetch, fakeSecrets } from './ai-leg-helpers.js';
import { enqueue } from '../src/jobs/queue.js';
import { nowIso } from '../src/core/util.js';

const schema = z.object({ title: z.string() });
const MAIN = { provider: 'openai_compatible', openaiCompatible: { label: 't', baseUrl: 'http://127.0.0.1:9972/v1', model: 'm', inputPerMTok: 0, outputPerMTok: 0 }, cacheResponses: false };
const ALL = ['openai_api_key', 'gemini_api_key', 'openrouter_api_key', 'agentrouter_api_key'];
const call = (db, settings, over = {}) => structuredCall({ db, secrets: fakeSecrets(ALL), settings, system: 'sys', user: 'usr', schema, schemaName: 'route.test.v1', ...over });
const hosts = (fetch) => fetch.requests.map((r) => r.host);

test.beforeEach(() => resetAllCircuits());

test('Gemini (the default pick) with Gemini as the main AI takes the main Gemini path, as "auto" did', async (t) => {
  const db = freshDb();
  const settings = settingsFor(db, { ai: { provider: 'gemini', gemini: { model: 'gemini-3.8-flash', inputPerMTok: 0, outputPerMTok: 0 }, cacheResponses: false } });
  assert.equal(settings.ai.taskProviders.ideas, 'gemini');
  const fetch = routedFetch([['generativelanguage.googleapis.com', ok('gemini-3.8-flash')]]);
  t.mock.method(globalThis, 'fetch', fetch);
  const res = await call(db, settings, { task: 'ideas', privacyClass: 'public' });
  assert.equal(res.provider, 'gemini');
  assert.equal(res.picked, undefined, 'the main path: no per-task leg');
  assert.deepEqual(hosts(fetch), ['generativelanguage.googleapis.com']);
});

test('Gemini (the default pick) with a paid main AI: Gemini answers, the paid main AI is not asked for that task', async (t) => {
  const db = freshDb();
  const settings = settingsFor(db, { ai: MAIN });
  const fetch = routedFetch([['generativelanguage.googleapis.com', ok()], ['127.0.0.1:9972', ok()]]);
  t.mock.method(globalThis, 'fetch', fetch);
  const res = await call(db, settings, { task: 'ideas', privacyClass: 'public' });
  assert.equal(res.provider, 'gemini');
  assert.deepEqual(hosts(fetch), ['generativelanguage.googleapis.com']);
});

test('a raw "auto" in a settings object (not read through the schema) still routes as Gemini', async (t) => {
  const db = freshDb();
  const base = settingsFor(db, { ai: MAIN });
  const settings = { ...base, ai: { ...base.ai, taskProviders: { ...base.ai.taskProviders, ideas: 'auto' } } };
  const fetch = routedFetch([['generativelanguage.googleapis.com', ok()], ['127.0.0.1:9972', ok()]]);
  t.mock.method(globalThis, 'fetch', fetch);
  assert.equal((await call(db, settings, { task: 'ideas', privacyClass: 'public' })).provider, 'gemini');
});

test('a task set to OpenRouter goes there first and never to the main AI', async (t) => {
  const db = freshDb();
  const settings = settingsFor(db, { ai: { ...MAIN, taskProviders: { ideas: 'openrouter' } } });
  const fetch = routedFetch([['openrouter.ai', ok()], ['127.0.0.1:9972', ok()]]);
  t.mock.method(globalThis, 'fetch', fetch);
  const res = await call(db, settings, { task: 'ideas', privacyClass: 'public' });
  assert.equal(res.provider, 'openrouter');
  assert.deepEqual(hosts(fetch), ['openrouter.ai']);
});

test('when the picked leg fails, the rest of the fallback order answers (still not the main AI)', async (t) => {
  const db = freshDb();
  const settings = settingsFor(db, { ai: { ...MAIN, taskProviders: { ideas: 'openrouter' } } });
  const fetch = routedFetch([['openrouter.ai', busy], ['generativelanguage.googleapis.com', ok()], ['127.0.0.1:9972', noCredit]]);
  t.mock.method(globalThis, 'fetch', fetch);
  const res = await call(db, settings, { task: 'ideas', privacyClass: 'public' });
  assert.equal(res.provider, 'gemini');
  assert.equal(hosts(fetch).includes('127.0.0.1'), false);
});

test('AgentRouter is never asked by the app: a stored "agentrouter" pick (even passed raw) goes to Gemini', async (t) => {
  const db = freshDb();
  const base = settingsFor(db, { ai: { ...MAIN, taskProviders: { script: 'agentrouter' } } });
  assert.equal(base.ai.taskProviders.script, 'gemini', 'read through the settings: Gemini');
  const raw = { ...base, ai: { ...base.ai, fallbackChain: ['agentrouter', 'gemini'], taskProviders: { ...base.ai.taskProviders, script: 'agentrouter' } } };
  const fetch = routedFetch([['agentrouter.org', ok()], ['generativelanguage.googleapis.com', ok()]]);
  t.mock.method(globalThis, 'fetch', fetch);
  for (const settings of [base, raw]) assert.equal((await call(db, settings, { task: 'script', privacyClass: 'public' })).provider, 'gemini');
  assert.equal(hosts(fetch).includes('agentrouter.org'), false);
});

test('the pick for one task does not change another task', async (t) => {
  const db = freshDb();
  const settings = settingsFor(db, { ai: { ...MAIN, taskProviders: { script: 'agentrouter' } } });
  const fetch = routedFetch([['generativelanguage.googleapis.com', ok()], ['agentrouter.org', ok()], ['127.0.0.1:9972', ok()]]);
  t.mock.method(globalThis, 'fetch', fetch);
  assert.equal((await call(db, settings, { task: 'comments' })).provider, 'gemini', 'comments keeps its own pick (Gemini)');
  assert.deepEqual(hosts(fetch), ['generativelanguage.googleapis.com']);
});

test('a task with no per-task pick (e.g. AI Edit chat) still uses the main AI first', async (t) => {
  const db = freshDb();
  const settings = settingsFor(db, { ai: MAIN });
  const fetch = routedFetch([['127.0.0.1:9972', ok()]]);
  t.mock.method(globalThis, 'fetch', fetch);
  assert.equal((await call(db, settings, { task: 'edit_chat' })).provider, 'openai_compatible');
});

test('AI Edit\'s "Gemini only" narrowing still wins over a task pick', async (t) => {
  const db = freshDb();
  const base = settingsFor(db, { ai: { cacheResponses: false, taskProviders: { script: 'openrouter' } } });
  const settings = { ...base, ai: { ...base.ai, fallbackOnly: ['gemini'] } };
  const fetch = routedFetch([['generativelanguage.googleapis.com', ok()], ['openrouter.ai', ok()]]);
  t.mock.method(globalThis, 'fetch', fetch);
  assert.equal((await call(db, settings, { task: 'script', privacyClass: 'public' })).provider, 'gemini');
  assert.deepEqual(hosts(fetch), ['generativelanguage.googleapis.com']);
});

test('free fallbacks switched off also switches the task picks off (main AI only)', async (t) => {
  const db = freshDb();
  const settings = settingsFor(db, { ai: { ...MAIN, freeFallbacks: false, taskProviders: { ideas: 'openrouter' } } });
  const fetch = routedFetch([['127.0.0.1:9972', ok()]]);
  t.mock.method(globalThis, 'fetch', fetch);
  assert.equal((await call(db, settings, { task: 'ideas', privacyClass: 'public' })).provider, 'openai_compatible');
});

// 25 Oct live probe: OpenRouter's free models were all busy (503) and the ideas job failed. A busy pick falls back.

test('a busy pick falls back to the next leg in the order, says so in the job in Hinglish, and is logged as a failure of the pick', async (t) => {
  const db = freshDb();
  const settings = settingsFor(db, { ai: { cacheResponses: false, taskProviders: { ideas: 'openrouter' } } });
  const fetch = routedFetch([['openrouter.ai', busy], ['generativelanguage.googleapis.com', ok('gemini-3.8-flash')]]);
  t.mock.method(globalThis, 'fetch', fetch);
  const job = enqueue(db, { type: 'ideas.refill', payload: {}, idempotencyKey: `t:${nowIso()}` });
  const res = await call(db, settings, { task: 'ideas', privacyClass: 'public', jobId: job.id });
  assert.equal(res.provider, 'gemini', 'the answer says who really answered');
  assert.equal(res.picked, 'openrouter');
  assert.match(res.note, /^OpenRouter was busy \(503\), this time from Gemini/);
  const events = db.all('SELECT level, message FROM job_events WHERE job_id = ?', job.id).map((e) => e.message);
  assert.ok(events.includes(res.note), JSON.stringify(events));
  const row = db.get('SELECT task, picked, answered, outcome, reason FROM ai_task_calls ORDER BY id DESC LIMIT 1');
  assert.deepEqual({ ...row }, { task: 'ideas', picked: 'openrouter', answered: 'gemini', outcome: 'fell_back', reason: 'busy (503)' });
});

test('a pick that answers itself is logged as ok, with no note', async (t) => {
  const db = freshDb();
  const settings = settingsFor(db, { ai: { cacheResponses: false, taskProviders: { ideas: 'openrouter' } } });
  t.mock.method(globalThis, 'fetch', routedFetch([['openrouter.ai', ok('nvidia/nemotron-3-ultra-550b-a55b:free')]]));
  const res = await call(db, settings, { task: 'ideas', privacyClass: 'public' });
  assert.equal(res.provider, 'openrouter');
  assert.equal(res.note, null);
  assert.equal(db.get('SELECT outcome FROM ai_task_calls ORDER BY id DESC LIMIT 1').outcome, 'ok');
});

test('a pick whose circuit is open is skipped ("abhi band"), the next leg answers, and it counts as a failure of the pick', async (t) => {
  const db = freshDb();
  const { recordFailure } = await import('../src/ai/circuit-breaker.js');
  for (let i = 0; i < 3; i += 1) recordFailure('openrouter');
  const settings = settingsFor(db, { ai: { cacheResponses: false, taskProviders: { ideas: 'openrouter' } } });
  const fetch = routedFetch([['generativelanguage.googleapis.com', ok()]]);
  t.mock.method(globalThis, 'fetch', fetch);
  const res = await call(db, settings, { task: 'ideas', privacyClass: 'public' });
  assert.equal(res.provider, 'gemini');
  assert.match(res.note, /^OpenRouter is temporarily unavailable/);
  assert.deepEqual(hosts(fetch), ['generativelanguage.googleapis.com']);
  assert.equal(db.get('SELECT outcome FROM ai_task_calls ORDER BY id DESC LIMIT 1').outcome, 'fell_back');
});

test('a private call never falls back to AgentRouter, even when it is next in the order', async (t) => {
  const db = freshDb();
  const settings = settingsFor(db, { ai: { cacheResponses: false, fallbackChain: ['agentrouter', 'gemini'], taskProviders: { comments: 'openrouter' } } });
  const fetch = routedFetch([['openrouter.ai', busy], ['agentrouter.org', ok()], ['generativelanguage.googleapis.com', ok()]]);
  t.mock.method(globalThis, 'fetch', fetch);
  const res = await call(db, settings, { task: 'comments' });
  assert.equal(res.provider, 'gemini');
  assert.equal(hosts(fetch).includes('agentrouter.org'), false);
});

test('a pick without its key is skipped (not a failure of that AI), and the note says "key nahi hai"', async (t) => {
  const db = freshDb();
  const settings = settingsFor(db, { ai: { cacheResponses: false, taskProviders: { ideas: 'openrouter' } } });
  t.mock.method(globalThis, 'fetch', routedFetch([['generativelanguage.googleapis.com', ok()]]));
  const res = await structuredCall({ db, secrets: fakeSecrets(['gemini_api_key']), settings, task: 'ideas', system: 's', user: 'u', schema, schemaName: 'route.test.v1', privacyClass: 'public' });
  assert.equal(res.provider, 'gemini');
  assert.match(res.note, /^OpenRouter has no key/);
  assert.equal(db.get('SELECT outcome FROM ai_task_calls ORDER BY id DESC LIMIT 1').outcome, 'skipped');
});

test('when every leg fails, the error names each one (not only the last)', async (t) => {
  const db = freshDb();
  const settings = settingsFor(db, { ai: { cacheResponses: false, taskProviders: { ideas: 'openrouter' } } });
  t.mock.method(globalThis, 'fetch', routedFetch([['openrouter.ai', busy], ['generativelanguage.googleapis.com', () => json(503, { error: { message: 'This model is currently experiencing high demand' } })]]));
  await assert.rejects(call(db, settings, { task: 'ideas', privacyClass: 'public' }), (err) => {
    assert.match(err.message, /openrouter/);
    assert.match(err.message, /gemini/);
    assert.equal(err.retryable, true);
    return true;
  });
  assert.equal(db.get('SELECT outcome FROM ai_task_calls ORDER BY id DESC LIMIT 1').outcome, 'failed');
});

test('a busy pick is still logged as its failure when the fallback answers from the cache', async (t) => {
  const db = freshDb();
  const settings = settingsFor(db, { ai: { cacheResponses: true, taskProviders: { ideas: 'openrouter' } } });
  t.mock.method(globalThis, 'fetch', routedFetch([['openrouter.ai', busy], ['generativelanguage.googleapis.com', ok()]]));
  await call(db, settings, { task: 'ideas', privacyClass: 'public' }); // Gemini answers, its answer is cached
  resetAllCircuits();
  const res = await call(db, settings, { task: 'ideas', privacyClass: 'public' });
  assert.equal(res.cached, true);
  const rows = db.all('SELECT outcome FROM ai_task_calls ORDER BY id').map((r) => r.outcome);
  assert.deepEqual(rows, ['fell_back', 'fell_back']);
});
