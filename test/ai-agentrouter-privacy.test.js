// AgentRouter (a third-party relay) gets public work only. These tests prove a private AI call can never reach
// agentrouter.org, whatever the settings say. fetch is mocked: no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { freshDb, settingsFor } from './helpers.js';
import { structuredCall, untrusted, aiConfigured } from '../src/ai/llm.js';
import { resetAllCircuits } from '../src/ai/circuit-breaker.js';
import { KEYS, ok, routedFetch, fakeSecrets } from './ai-leg-helpers.js';

const schema = z.object({ title: z.string() });
const AR_ONLY = { ai: { cacheResponses: false, fallbackChain: ['agentrouter'] } };
const call = (db, settings, secrets, over = {}) => structuredCall({ db, secrets, settings, system: 'sys', user: 'TOPIC: RAG explained', schema, schemaName: 'ar.test.v1', ...over });
const agentrouterHits = (fetch) => fetch.requests.filter((r) => r.host === 'agentrouter.org' || r.host === 'ps.air-outer.com');

test.beforeEach(() => resetAllCircuits());

test('a public call (script from public facts) reaches AgentRouter with only its own key, at $0', async (t) => {
  const db = freshDb();
  const settings = settingsFor(db, AR_ONLY);
  const fetch = routedFetch([['agentrouter.org', ok('gpt-6.1-sol')]]);
  t.mock.method(globalThis, 'fetch', fetch);
  const res = await call(db, settings, fakeSecrets(['agentrouter_api_key']), { task: 'script', privacyClass: 'public' });
  assert.equal(res.provider, 'agentrouter');
  assert.equal(res.usd, 0);
  assert.equal(fetch.requests.length, 1);
  assert.equal(fetch.requests[0].url, 'https://agentrouter.org/v1/chat/completions');
  assert.equal(fetch.requests[0].auth, `Bearer ${KEYS.agentrouter_api_key}`);
  assert.equal(fetch.requests[0].body.model, 'gpt-6.1-sol');
  assert.equal(Object.hasOwn(fetch.requests[0].body, 'response_format'), false);
  assert.equal(db.get("SELECT actual_usd FROM cost_ledger WHERE provider = 'agentrouter'").actual_usd, 0);
});

const PRIVATE_CALLS = [
  ['a comment reply (private task) that claims public', { task: 'comments', privacyClass: 'public' }],
  ['an AI Edit chat request', { task: 'edit_chat', privacyClass: 'public' }],
  ['a take review (his recorded voice, as text)', { task: 'take_review', privacyClass: 'public' }],
  ['a storyboard (learned from his edits)', { task: 'storyboard', privacyClass: 'public' }],
  ['a scene rewrite (his request)', { task: 'scene', privacyClass: 'public' }],
  ['a voice transliteration (no task name)', { privacyClass: 'public' }],
  ['a script call that does not say its class', { task: 'script' }],
  ['a script call with his editor request', { task: 'script', privacyClass: 'public', user: 'TOPIC: x\n\nEDITOR REQUEST (from the channel owner): mention my course' }],
  ['idea drafts that include viewer comments', { task: 'ideas', privacyClass: 'public', user: `QUESTIONS:\n${untrusted('comment', { platform: 'youtube' }, 'bhai agents pe video')}` }],
  ['an image post with his request', { task: 'imagepost', privacyClass: 'public', user: 'OWNER REQUEST: add my phone number' }],
];

for (const [name, over] of PRIVATE_CALLS) {
  test(`never reaches AgentRouter: ${name}`, async (t) => {
    const db = freshDb();
    const settings = settingsFor(db, AR_ONLY);
    const secrets = fakeSecrets(['agentrouter_api_key']);
    const fetch = routedFetch([['agentrouter.org', ok()]]);
    t.mock.method(globalThis, 'fetch', fetch);
    await assert.rejects(call(db, settings, secrets, over), (err) => {
      assert.equal(err.code, 'egress_blocked');
      assert.match(err.message, /public/);
      return true;
    });
    assert.equal(agentrouterHits(fetch).length, 0);
    assert.equal(secrets.read.includes('agentrouter_api_key'), false, 'its key is not even read');
  });
}

test('a private call with AgentRouter first in the order goes to Gemini instead', async (t) => {
  const db = freshDb();
  const settings = settingsFor(db, { ai: { cacheResponses: false, fallbackChain: ['agentrouter', 'gemini'] } });
  const fetch = routedFetch([['agentrouter.org', ok()], ['generativelanguage.googleapis.com', ok()]]);
  t.mock.method(globalThis, 'fetch', fetch);
  const res = await call(db, settings, fakeSecrets(['agentrouter_api_key', 'gemini_api_key']), { task: 'comments' });
  assert.equal(res.provider, 'gemini');
  assert.equal(agentrouterHits(fetch).length, 0);
});

test('a private script picked for AgentRouter in Settings → AI still never goes there', async (t) => {
  const db = freshDb();
  const settings = settingsFor(db, { ai: { cacheResponses: false, taskProviders: { script: 'agentrouter' } } });
  const fetch = routedFetch([['agentrouter.org', ok()], ['generativelanguage.googleapis.com', ok()]]);
  t.mock.method(globalThis, 'fetch', fetch);
  const res = await call(db, settings, fakeSecrets(['agentrouter_api_key', 'gemini_api_key']), {
    task: 'script', privacyClass: 'public', user: 'EDITOR REQUEST (from the channel owner): shorter please',
  });
  assert.equal(res.provider, 'gemini');
  assert.equal(agentrouterHits(fetch).length, 0);
});

test('a main AI pointed at AgentRouter (local config) is refused before any key is read', async (t) => {
  const db = freshDb();
  const base = settingsFor(db, { ai: { cacheResponses: false } });
  for (const baseUrl of ['https://agentrouter.org/v1', 'https://ps.air-outer.com/v1']) {
    // Built directly: the dashboard allowlist would refuse this host; local-tools.json could still set it.
    const settings = { ...base, ai: { ...base.ai, provider: 'openai_compatible', openaiCompatible: { ...base.ai.openaiCompatible, baseUrl, model: 'gpt-6.1-sol' } } };
    const secrets = fakeSecrets(['openai_api_key']);
    const fetch = routedFetch([]);
    t.mock.method(globalThis, 'fetch', fetch);
    await assert.rejects(call(db, settings, secrets, { task: 'comments' }), (err) => err.code === 'egress_blocked');
    assert.equal(fetch.requests.length, 0);
    assert.equal(secrets.read.length, 0);
    t.mock.restoreAll();
  }
});

test('feedback-wrapped text is refused for every provider, before any request', async (t) => {
  const db = freshDb();
  const settings = settingsFor(db, { ai: { cacheResponses: false, fallbackChain: ['gemini', 'openrouter', 'agentrouter'] } });
  const fetch = routedFetch([['agentrouter.org', ok()], ['openrouter.ai', ok()], ['generativelanguage.googleapis.com', ok()]]);
  t.mock.method(globalThis, 'fetch', fetch);
  await assert.rejects(call(db, settings, fakeSecrets(['gemini_api_key', 'openrouter_api_key', 'agentrouter_api_key']), {
    task: 'script', privacyClass: 'public', user: untrusted('feedback', {}, 'hook weak tha'),
  }), (err) => err.code === 'egress_blocked');
  assert.equal(fetch.requests.length, 0);
});

test('an AgentRouter key alone does not count as "AI configured" (private tasks keep their templates)', () => {
  const db = freshDb();
  const settings = settingsFor(db, AR_ONLY);
  assert.equal(aiConfigured(settings, fakeSecrets(['agentrouter_api_key'])), false);
  assert.equal(aiConfigured(settings, fakeSecrets(['agentrouter_api_key']), { privacyClass: 'public' }), true);
});
