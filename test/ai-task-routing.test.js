// Per-task provider choice (Settings → AI → taskProviders). fetch is mocked: no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { freshDb, settingsFor } from './helpers.js';
import { structuredCall } from '../src/ai/llm.js';
import { resetAllCircuits } from '../src/ai/circuit-breaker.js';
import { ok, busy, noCredit, routedFetch, fakeSecrets } from './ai-leg-helpers.js';

const schema = z.object({ title: z.string() });
const MAIN = { provider: 'openai_compatible', openaiCompatible: { label: 't', baseUrl: 'http://127.0.0.1:9972/v1', model: 'm', inputPerMTok: 0, outputPerMTok: 0 }, cacheResponses: false };
const ALL = ['openai_api_key', 'gemini_api_key', 'openrouter_api_key', 'agentrouter_api_key'];
const call = (db, settings, over = {}) => structuredCall({ db, secrets: fakeSecrets(ALL), settings, system: 'sys', user: 'usr', schema, schemaName: 'route.test.v1', ...over });
const hosts = (fetch) => fetch.requests.map((r) => r.host);

test.beforeEach(() => resetAllCircuits());

test('auto (the default) keeps the old order: the main AI first', async (t) => {
  const db = freshDb();
  const settings = settingsFor(db, { ai: MAIN });
  const fetch = routedFetch([['127.0.0.1:9972', ok()]]);
  t.mock.method(globalThis, 'fetch', fetch);
  assert.equal((await call(db, settings, { task: 'ideas', privacyClass: 'public' })).provider, 'openai_compatible');
  assert.deepEqual(hosts(fetch), ['127.0.0.1']);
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

test('a public task picked for AgentRouter goes to AgentRouter', async (t) => {
  const db = freshDb();
  const settings = settingsFor(db, { ai: { ...MAIN, taskProviders: { script: 'agentrouter' } } });
  const fetch = routedFetch([['agentrouter.org', ok()]]);
  t.mock.method(globalThis, 'fetch', fetch);
  const res = await call(db, settings, { task: 'script', privacyClass: 'public' });
  assert.equal(res.provider, 'agentrouter');
  assert.deepEqual(hosts(fetch), ['agentrouter.org']);
});

test('the pick for one task does not change another task', async (t) => {
  const db = freshDb();
  const settings = settingsFor(db, { ai: { ...MAIN, taskProviders: { script: 'agentrouter' } } });
  const fetch = routedFetch([['127.0.0.1:9972', ok()]]);
  t.mock.method(globalThis, 'fetch', fetch);
  assert.equal((await call(db, settings, { task: 'comments' })).provider, 'openai_compatible');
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
