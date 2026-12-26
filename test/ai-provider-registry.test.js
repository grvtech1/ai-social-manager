// The frozen registry of the free AI providers (src/ai/provider-registry.js). No network, no secrets.
import test from 'node:test';
import assert from 'node:assert/strict';
import { PROVIDERS, providerById, assertFreeModel, isFreeModelId, DEFAULT_FALLBACK_CHAIN } from '../src/ai/provider-registry.js';
import { SECRET_DEFS } from '../src/core/secrets.js';
import { defaultSettings } from '../src/core/settings.js';

test('the registry and every entry in it are frozen', () => {
  assert.ok(Object.isFrozen(PROVIDERS));
  for (const p of PROVIDERS) {
    assert.ok(Object.isFrozen(p), `${p.id} is frozen`);
    assert.ok(Object.isFrozen(p.backupModels), `${p.id}.backupModels is frozen`);
  }
});

test('ids are unique and every provider has its own https host and a real Secrets slot', () => {
  const ids = PROVIDERS.map((p) => p.id);
  assert.equal(new Set(ids).size, ids.length);
  const hosts = PROVIDERS.map((p) => p.host);
  assert.equal(new Set(hosts).size, hosts.length, 'no two providers share a host');
  for (const p of PROVIDERS) {
    const url = new URL(p.baseUrl);
    assert.equal(url.protocol, 'https:', `${p.id} uses https`);
    assert.equal(url.hostname, p.host, `${p.id}.baseUrl is on its own host`);
    assert.ok(SECRET_DEFS[p.secretName], `${p.id}.secretName "${p.secretName}" is a Secrets slot`);
    assert.ok(p.timeoutMs >= 10_000 && p.timeoutMs <= 180_000, `${p.id} has a sane timeout`);
    assert.ok(['any', 'public_only'].includes(p.privacy), `${p.id} has a privacy scope`);
  }
});

test('Gemini stays first in the default fallback order, then OpenRouter; AgentRouter is opt-in', () => {
  assert.deepEqual(DEFAULT_FALLBACK_CHAIN, ['gemini', 'openrouter']);
  assert.ok(Object.isFrozen(DEFAULT_FALLBACK_CHAIN));
});

test('OpenRouter: official base URL, free model ids only, no response_format sent', () => {
  const p = providerById('openrouter');
  assert.equal(p.baseUrl, 'https://openrouter.ai/api/v1'); // openrouter.ai/docs/api-reference/authentication
  assert.equal(p.secretName, 'openrouter_api_key');
  assert.equal(p.freeModelsOnly, true);
  for (const m of [p.defaultModel, ...p.backupModels]) assert.ok(isFreeModelId(m), `${m} is a :free id`);
  // Not every free model lists response_format (models API, 25 Oct): JSON comes from the prompt + repair.
  assert.equal(p.jsonMode, false);
  assert.equal(p.privacy, 'any');
});

test('AgentRouter: a third-party relay on agentrouter.org, public work only, Hinglish warning in its label', () => {
  const p = providerById('agentrouter');
  assert.equal(p.baseUrl, 'https://agentrouter.org/v1'); // agentrouter.org/docs/codex.html: OpenAI-compatible base URL
  assert.equal(p.host, 'agentrouter.org');
  assert.equal(p.secretName, 'agentrouter_api_key');
  assert.equal(p.privacy, 'public_only');
  assert.equal(p.relay, true);
  assert.match(p.label, /third-party relay/i);
  assert.match(p.labelHi, /data goes through their server/);
  assert.equal(p.jsonMode, false, 'structured output support is not confirmed: prompt + repair only');
});

test('OpenRouter and AgentRouter allow a long script: at least 2 minutes per model, at most 3', () => {
  // A script expects ~4,500 output tokens (llm.js EXPECTED_OUTPUT); free models often stream 40-60 tokens a second.
  for (const id of ['openrouter', 'agentrouter']) {
    const { timeoutMs } = providerById(id);
    assert.ok(timeoutMs >= 120_000 && timeoutMs <= 180_000, `${id}: ${timeoutMs}`);
  }
});

test('the dashboard allowlist for the main AI never contains the relay (it gets private work)', async () => {
  const { ALLOWED_BASE_URL_HOSTS } = await import('../src/core/local-tools.js');
  for (const host of ['agentrouter.org', 'api.agentrouter.org', 'ps.air-outer.com']) assert.equal(ALLOWED_BASE_URL_HOSTS.includes(host), false, host);
});

test('providerById returns null for an unknown id', () => {
  assert.equal(providerById('nope'), null);
  assert.equal(providerById(undefined), null);
});

test('isFreeModelId accepts only "vendor/model:free" ids', () => {
  for (const id of ['nvidia/nemotron-3-ultra-550b-a55b:free', 'google/gemma-4-31b-it:free', 'nvidia/nemotron-3.5-lightning:free']) {
    assert.equal(isFreeModelId(id), true, id);
  }
  for (const id of ['openai/gpt-4o', 'openai/gpt-4o:free ', 'x:free', 'some:free-model', 'openrouter/auto', ':free', '', null, undefined, 42]) {
    assert.equal(isFreeModelId(id), false, String(id));
  }
});

test('assertFreeModel refuses a paid OpenRouter id with a clear error and lets free ids through', () => {
  const p = providerById('openrouter');
  assert.doesNotThrow(() => assertFreeModel(p, 'google/gemma-4-31b-it:free'));
  assert.throws(() => assertFreeModel(p, 'openai/gpt-4o'), (err) => {
    assert.equal(err.code, 'paid_model_refused');
    assert.equal(err.status, 412);
    assert.match(err.message, /openai\/gpt-4o/);
    assert.match(err.message, /:free/);
    return true;
  });
});

test('assertFreeModel does nothing for a provider without the free-only rule', () => {
  assert.doesNotThrow(() => assertFreeModel(providerById('gemini'), 'gemini-3.8-flash'));
});

test('OpenRouter free models stand in the order of their health: the one that was down is last', () => {
  const p = providerById('openrouter');
  assert.deepEqual([...new Set([p.defaultModel, ...p.backupModels])], ['google/gemma-4-31b-it:free', 'nvidia/nemotron-3.5-lightning:free', 'nvidia/nemotron-3-ultra-550b-a55b:free']);
  assert.equal(defaultSettings().ai.fallbackModels.openrouter, p.defaultModel);
});
