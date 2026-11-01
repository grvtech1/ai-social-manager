// One free leg may spend about its own timeout (150 s for OpenRouter / AgentRouter) across ALL its models, not 150 s per
// model: on 25 Oct three busy OpenRouter models held the ideas job for 7+ minutes. fetch and the clock are fakes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { freshDb, settingsFor } from './helpers.js';
import { structuredCall, LEG_MIN_MODEL_MS, legTimeLeft } from '../src/ai/llm.js';
import { providerById } from '../src/ai/provider-registry.js';
import { ok, json, routedFetch, fakeSecrets } from './ai-leg-helpers.js';

const schema = z.object({ title: z.string() });
const KEYS = ['gemini_api_key', 'openrouter_api_key'];

/** A clock that moves `stepMs` every time OpenRouter is asked (a model that answers 503 after a long wait). */
function slowBusyOpenRouter(stepMs) {
  const clock = { t: 1_000_000 };
  const fetch = routedFetch([
    ['openrouter.ai', () => { clock.t += stepMs; return json(503, { error: { message: 'This model is currently experiencing high demand' } }); }],
    ['generativelanguage.googleapis.com', ok('gemini-3.8-flash')],
  ]);
  return { fetch, now: () => clock.t };
}

test('the time left for a leg is its own timeout minus what its earlier models used', () => {
  const leg = providerById('openrouter');
  assert.equal(leg.timeoutMs, 150_000);
  assert.equal(legTimeLeft(leg, 0, 0), 150_000);
  assert.equal(legTimeLeft(leg, 0, 100_000), 50_000);
  assert.equal(legTimeLeft(leg, 0, 160_000), 0);
  assert.ok(LEG_MIN_MODEL_MS >= 10_000 && LEG_MIN_MODEL_MS <= 30_000);
});

test('three busy OpenRouter models: the leg stops at its 150 s cap, then Gemini answers (not 3 × 150 s)', async (t) => {
  const db = freshDb();
  const settings = settingsFor(db, { ai: { cacheResponses: false, taskProviders: { ideas: 'openrouter' } } });
  const { fetch, now } = slowBusyOpenRouter(100_000);
  t.mock.method(globalThis, 'fetch', fetch);
  const start = now();
  const res = await structuredCall({ db, secrets: fakeSecrets(KEYS), settings, task: 'ideas', system: 's', user: 'u', schema, schemaName: 'cap.test.v1', privacyClass: 'public', now });
  assert.equal(res.provider, 'gemini');
  const openrouterCalls = fetch.requests.filter((r) => r.host === 'openrouter.ai');
  assert.equal(openrouterCalls.length, 2, 'model 1 used 100 s, model 2 got the last 50 s, model 3 was not asked');
  assert.ok(now() - start <= 200_000);
  assert.match(res.note, /OpenRouter was busy \(503\)/);
});

test('a fast busy answer leaves time for the backup models (each model still tried)', async (t) => {
  const db = freshDb();
  const settings = settingsFor(db, { ai: { cacheResponses: false, taskProviders: { ideas: 'openrouter' } } });
  const { fetch, now } = slowBusyOpenRouter(1_000);
  t.mock.method(globalThis, 'fetch', fetch);
  const res = await structuredCall({ db, secrets: fakeSecrets(KEYS), settings, task: 'ideas', system: 's', user: 'u', schema, schemaName: 'cap.test.v1', privacyClass: 'public', now });
  assert.equal(res.provider, 'gemini');
  assert.equal(fetch.requests.filter((r) => r.host === 'openrouter.ai').length, 3);
});

test('less than the minimum left: the next model is not started', async (t) => {
  const db = freshDb();
  const settings = settingsFor(db, { ai: { cacheResponses: false, taskProviders: { ideas: 'openrouter' } } });
  const { fetch, now } = slowBusyOpenRouter(150_000 - LEG_MIN_MODEL_MS + 1);
  t.mock.method(globalThis, 'fetch', fetch);
  await structuredCall({ db, secrets: fakeSecrets(KEYS), settings, task: 'ideas', system: 's', user: 'u', schema, schemaName: 'cap.test.v1', privacyClass: 'public', now });
  assert.equal(fetch.requests.filter((r) => r.host === 'openrouter.ai').length, 1);
});
