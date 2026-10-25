// AgentRouter (a third-party relay) is off for the app since 25 Oct: its Terms of Use (clause I.7) forbid content work,
// and the app's live call was refused. These tests prove no AI call of the app ever reaches agentrouter.org, public or
// private, whatever the stored settings say, and that its key is never even read. fetch is mocked: no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { freshDb, settingsFor } from './helpers.js';
import { structuredCall, untrusted, aiConfigured } from '../src/ai/llm.js';
import { resetAllCircuits } from '../src/ai/circuit-breaker.js';
import { isAppLeg, providerById } from '../src/ai/provider-registry.js';
import { nowIso } from '../src/core/util.js';
import { getSettings } from '../src/core/settings.js';
import { ok, routedFetch, fakeSecrets } from './ai-leg-helpers.js';

const schema = z.object({ title: z.string() });
const call = (db, settings, secrets, over = {}) => structuredCall({ db, secrets, settings, system: 'sys', user: 'TOPIC: RAG explained', schema, schemaName: 'ar.test.v1', ...over });
const agentrouterHits = (fetch) => fetch.requests.filter((r) => r.host === 'agentrouter.org' || r.host === 'ps.air-outer.com');

/** Settings as an old save left them: AgentRouter first in the order and picked for the public tasks. */
function oldAgentRouterSettings(db) {
  const stored = { ai: { cacheResponses: false, fallbackChain: ['agentrouter'], taskProviders: { script: 'agentrouter', ideas: 'agentrouter', extract: 'agentrouter', imagepost: 'agentrouter' } } };
  db.run("INSERT INTO settings (key, value_json, updated_at) VALUES ('app', ?, ?)", JSON.stringify(stored), nowIso());
  return getSettings(db);
}

test.beforeEach(() => resetAllCircuits());

test('the registry keeps AgentRouter (old settings and the Secrets slot name it) but marks it off for the app', () => {
  const p = providerById('agentrouter');
  assert.equal(p.appUse, false);
  assert.match(p.offReason, /sirf coding tools/);
  assert.equal(isAppLeg('agentrouter'), false);
  assert.equal(isAppLeg('gemini') && isAppLeg('openrouter'), true);
});

const CALLS = [
  ['a public script draft', { task: 'script', privacyClass: 'public' }],
  ['public idea drafts', { task: 'ideas', privacyClass: 'public' }],
  ['a public source summary', { task: 'extract', privacyClass: 'public' }],
  ['a public image post', { task: 'imagepost', privacyClass: 'public' }],
  ['a comment reply (private task) that claims public', { task: 'comments', privacyClass: 'public' }],
  ['an AI Edit chat request', { task: 'edit_chat', privacyClass: 'public' }],
  ['a scene rewrite (his request)', { task: 'scene', privacyClass: 'public' }],
  ['a voice transliteration (no task name)', { privacyClass: 'public' }],
  ['a script call with his editor request', { task: 'script', privacyClass: 'public', user: 'TOPIC: x\n\nEDITOR REQUEST (from the channel owner): mention my course' }],
  ['idea drafts that include viewer comments', { task: 'ideas', privacyClass: 'public', user: `QUESTIONS:\n${untrusted('comment', { platform: 'youtube' }, 'bhai agents pe video')}` }],
];

for (const [name, over] of CALLS) {
  test(`never reaches AgentRouter, even with old AgentRouter settings and only its key: ${name}`, async (t) => {
    const db = freshDb();
    const settings = oldAgentRouterSettings(db);
    const secrets = fakeSecrets(['agentrouter_api_key']);
    const fetch = routedFetch([['agentrouter.org', ok()]]);
    t.mock.method(globalThis, 'fetch', fetch);
    await assert.rejects(call(db, settings, secrets, over), (err) => {
      assert.match(`${err.message} ${err.hint ?? ''}`, /AgentRouter|Gemini/);
      return true;
    });
    assert.equal(agentrouterHits(fetch).length, 0);
    assert.equal(secrets.read.includes('agentrouter_api_key'), false, 'its key is not even read');
  });
}

test('with old AgentRouter settings, Gemini answers instead', async (t) => {
  const db = freshDb();
  const settings = oldAgentRouterSettings(db);
  const fetch = routedFetch([['agentrouter.org', ok()], ['generativelanguage.googleapis.com', ok()]]);
  t.mock.method(globalThis, 'fetch', fetch);
  for (const task of ['script', 'ideas', 'comments']) {
    const res = await call(db, settings, fakeSecrets(['agentrouter_api_key', 'gemini_api_key']), { task, privacyClass: 'public' });
    assert.equal(res.provider, 'gemini', task);
  }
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
    // A task without a per-task pick goes to the main AI, so the main AI's host check is what refuses it.
    await assert.rejects(call(db, settings, secrets, { task: 'edit_chat' }), (err) => err.code === 'egress_blocked');
    assert.equal(fetch.requests.length, 0);
    assert.equal(secrets.read.length, 0);
    t.mock.restoreAll();
  }
});

test('feedback-wrapped text is refused for every provider, before any request', async (t) => {
  const db = freshDb();
  const settings = settingsFor(db, { ai: { cacheResponses: false, fallbackChain: ['gemini', 'openrouter'] } });
  const fetch = routedFetch([['agentrouter.org', ok()], ['openrouter.ai', ok()], ['generativelanguage.googleapis.com', ok()]]);
  t.mock.method(globalThis, 'fetch', fetch);
  await assert.rejects(call(db, settings, fakeSecrets(['gemini_api_key', 'openrouter_api_key', 'agentrouter_api_key']), {
    task: 'script', privacyClass: 'public', user: untrusted('feedback', {}, 'hook weak tha'),
  }), (err) => err.code === 'egress_blocked');
  assert.equal(fetch.requests.length, 0);
});

test('an AgentRouter key alone does not count as "AI configured", for public work either', () => {
  const db = freshDb();
  const settings = oldAgentRouterSettings(db);
  assert.equal(aiConfigured(settings, fakeSecrets(['agentrouter_api_key'])), false);
  assert.equal(aiConfigured(settings, fakeSecrets(['agentrouter_api_key']), { privacyClass: 'public' }), false);
});

test('only an AgentRouter key stored: the error says it is off for the app and what to add instead', async (t) => {
  const db = freshDb();
  const settings = oldAgentRouterSettings(db);
  t.mock.method(globalThis, 'fetch', routedFetch([]));
  await assert.rejects(call(db, settings, fakeSecrets(['agentrouter_api_key']), { task: 'script', privacyClass: 'public' }), (err) => {
    assert.match(err.message, /AgentRouter/);
    assert.match(err.hint, /Gemini|OpenRouter/);
    return true;
  });
});
