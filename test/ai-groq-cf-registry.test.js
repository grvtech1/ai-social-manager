// The Groq and Cloudflare Workers AI legs (4 Nov 2026): registry entries, the free-model allow-lists, the egress rules,
// the Secrets slots and the settings. No network, no real keys, no DPAPI (the secret store runs on its AES key file).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { freshDb, settingsFor } from './helpers.js';
import { defaultSettings, getSettings, updateSettings } from '../src/core/settings.js';
import { nowIso } from '../src/core/util.js';
import { SECRET_DEFS, createSecretStore } from '../src/core/secrets.js';
import {
  DEFAULT_FALLBACK_CHAIN, PROVIDERS, PROVIDER_IDS, TASK_PICKS, assertFreeModel, isAppLeg, isFreeModelFor, legHasSecrets, providerById,
} from '../src/ai/provider-registry.js';
import { PRIVACY, assertMainAiHost, assertProviderAllowed, assertProviderHost, providerAllows } from '../src/ai/egress-guard.js';
import { legBaseUrl } from '../src/ai/leg-endpoint.js';

const groq = providerById('groq');
const cf = providerById('cloudflare');
const ACCOUNT = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
const stub = (names) => ({ has: (n) => names.includes(n), get: async (n) => (names.includes(n) ? ACCOUNT : null) });

test('Groq: official OpenAI-compatible base URL, its own host and key slot, public work only, JSON mode on', () => {
  assert.ok(groq, 'groq is in the registry');
  assert.equal(groq.baseUrl, 'https://api.groq.com/openai/v1'); // console.groq.com/docs/openai
  assert.equal(groq.host, 'api.groq.com');
  assert.equal(groq.secretName, 'groq_api_key');
  assert.equal(groq.privacy, 'public_only');
  assert.equal(groq.relay, false);
  assert.equal(groq.appUse, true);
  assert.equal(groq.jsonMode, true, 'json_object mode is supported by all Groq models (console.groq.com/docs/structured-outputs)');
  assert.equal(groq.freeModelsOnly, true);
  assert.equal(groq.modelKey, 'groq');
});

test('Groq models: the three ids that share the free limits, nothing else', () => {
  assert.equal(groq.defaultModel, 'openai/gpt-oss-120b');
  assert.deepEqual([...groq.backupModels], ['openai/gpt-oss-20b', 'qwen/qwen3.8-27b']);
  assert.deepEqual([...groq.allowedModels], ['openai/gpt-oss-120b', 'openai/gpt-oss-20b', 'qwen/qwen3.8-27b']);
});

test('Cloudflare: base URL built from the account id, its own host, token + account id slots, public work only', () => {
  assert.ok(cf, 'cloudflare is in the registry');
  assert.equal(cf.baseUrl, 'https://api.cloudflare.com/client/v4/accounts/{account_id}/ai/v1'); // developers.cloudflare.com/workers-ai/configuration/open-ai-compatibility/
  assert.equal(cf.host, 'api.cloudflare.com');
  assert.equal(cf.secretName, 'cloudflare_api_token');
  assert.equal(cf.accountIdSecret, 'cloudflare_account_id');
  assert.equal(cf.privacy, 'public_only');
  assert.equal(cf.relay, false);
  assert.equal(cf.appUse, true);
  assert.equal(cf.jsonMode, false, 'gpt-oss is not on Cloudflare\'s JSON-mode list: the schema goes in the prompt and the repair step reads the answer');
  assert.ok(cf.maxOutputTokens >= 4500, 'Workers AI text models default to 256 output tokens, so the leg sends its own limit');
});

test('Cloudflare models: only those the pricing page does not put behind a paid plan, and the three chosen', () => {
  assert.equal(cf.defaultModel, '@cf/openai/gpt-oss-120b');
  assert.deepEqual([...cf.backupModels], ['@cf/openai/gpt-oss-20b', '@cf/meta/llama-3.3-70b-instruct-fp8-fast']);
  assert.deepEqual([...cf.allowedModels], ['@cf/openai/gpt-oss-120b', '@cf/openai/gpt-oss-20b', '@cf/meta/llama-3.3-70b-instruct-fp8-fast']);
  // Listed on developers.cloudflare.com/workers-ai/platform/pricing/ as needing a paid billing method.
  for (const paid of ['@cf/moonshotai/kimi-k2.6', '@cf/moonshotai/kimi-k2.7-code', '@cf/zai-org/glm-5.2', '@cf/zai-org/glm-5.3', '@cf/zai-org/glm-5.3-flash',
    '@cf/deepseek-ai/deepseek-v4-flash-0731', '@cf/deepseek-ai/deepseek-v4.1-flash-1017', '@cf/deepseek-ai/deepseek-v4-pro-0813']) {
    assert.equal(isFreeModelFor(cf, paid), false, paid);
  }
});

test('the new entries are frozen, unique, https, on their own host, with real Secrets slots', () => {
  for (const p of [groq, cf]) {
    assert.ok(Object.isFrozen(p), `${p.id} frozen`);
    assert.ok(Object.isFrozen(p.backupModels), `${p.id}.backupModels frozen`);
    assert.ok(Object.isFrozen(p.allowedModels), `${p.id}.allowedModels frozen`);
    assert.equal(new URL(p.baseUrl).protocol, 'https:');
    assert.equal(new URL(p.baseUrl).hostname, p.host);
    assert.ok(SECRET_DEFS[p.secretName], `${p.id} key slot`);
    for (const m of [p.defaultModel, ...p.backupModels]) assert.ok(p.allowedModels.includes(m), `${p.id}: ${m} is on its own list`);
  }
  assert.ok(SECRET_DEFS[cf.accountIdSecret]);
  assert.equal(new Set(PROVIDERS.map((p) => p.id)).size, PROVIDERS.length);
  assert.equal(new Set(PROVIDERS.map((p) => p.host)).size, PROVIDERS.length, 'no two providers share a host');
  assert.ok(PROVIDER_IDS.includes('groq') && PROVIDER_IDS.includes('cloudflare'));
  assert.ok(isAppLeg('groq') && isAppLeg('cloudflare'));
});

test('defaults do not change: the order is still Gemini then OpenRouter, private picks are still those two', () => {
  assert.deepEqual([...DEFAULT_FALLBACK_CHAIN], ['gemini', 'openrouter']);
  assert.deepEqual([...TASK_PICKS.private], ['gemini', 'openrouter']);
  assert.deepEqual([...TASK_PICKS.public], ['gemini', 'openrouter', 'groq', 'cloudflare']);
  assert.ok(Object.isFrozen(TASK_PICKS.public));
});

test('the free-model guard refuses any other id for Groq and Cloudflare, with an error that names the allowed ones', () => {
  for (const [p, bad] of [[groq, 'llama-3.3-70b-versatile'], [groq, 'openai/gpt-oss-120b '], [groq, ''], [groq, undefined],
    [cf, '@cf/moonshotai/kimi-k2.6'], [cf, '@cf/openai/gpt-oss-120b/../x'], [cf, 'openai/gpt-oss-120b'], [cf, null]]) {
    assert.equal(isFreeModelFor(p, bad), false, `${p.id} ${String(bad)}`);
    assert.throws(() => assertFreeModel(p, bad), (err) => {
      assert.equal(err.code, 'paid_model_refused');
      assert.equal(err.status, 412);
      assert.match(err.message, /not on the free list/);
      assert.match(err.message, new RegExp(p.defaultModel.replace(/[/.]/g, '\\$&')));
      return true;
    }, `${p.id} ${String(bad)}`);
  }
  for (const p of [groq, cf]) for (const m of p.allowedModels) assert.doesNotThrow(() => assertFreeModel(p, m), m);
});

test('the OpenRouter and Gemini rules are unchanged', () => {
  assert.equal(isFreeModelFor(providerById('openrouter'), 'google/gemma-4-31b-it:free'), true);
  assert.equal(isFreeModelFor(providerById('openrouter'), 'openai/gpt-4o'), false);
  assert.equal(isFreeModelFor(providerById('gemini'), 'anything'), true);
  assert.throws(() => assertFreeModel(providerById('openrouter'), 'openai/gpt-4o'), /not a free model/);
});

test('egress: a main AI he set to Groq himself (api.groq.com is on the dashboard allow-list) still works as before; the relay is still blocked', () => {
  assert.doesNotThrow(() => assertMainAiHost('https://api.groq.com/openai/v1'));
  assert.doesNotThrow(() => assertMainAiHost('https://api.cloudflare.com/client/v4/accounts/x/ai/v1'));
  assert.throws(() => assertMainAiHost('https://agentrouter.org/v1'), (err) => err.code === 'egress_blocked');
});

test('egress: both legs get public work only, never private', () => {
  for (const p of [groq, cf]) {
    assert.equal(providerAllows(p, PRIVACY.PUBLIC), true);
    assert.equal(providerAllows(p, PRIVACY.PRIVATE), false);
    assert.doesNotThrow(() => assertProviderAllowed(p, PRIVACY.PUBLIC));
    assert.throws(() => assertProviderAllowed(p, PRIVACY.PRIVATE), (err) => {
      assert.equal(err.code, 'egress_blocked');
      assert.match(err.message, /only gets public work/);
      assert.ok(!/AgentRouter/.test(`${err.message} ${err.hint}`), 'the hint is not AgentRouter\'s');
      return true;
    });
  }
});

test('egress: a key goes only to its own https host', () => {
  assert.doesNotThrow(() => assertProviderHost(groq, 'https://api.groq.com/openai/v1/chat/completions'));
  assert.doesNotThrow(() => assertProviderHost(cf, `https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}/ai/v1/chat/completions`));
  for (const [p, url] of [
    [groq, 'https://api.cloudflare.com/openai/v1/chat/completions'], [cf, 'https://api.groq.com/v1/chat/completions'],
    [groq, 'http://api.groq.com/openai/v1/chat/completions'], [groq, 'https://api.groq.com.evil.example/openai/v1'],
    [cf, 'https://evil.example/api.cloudflare.com/ai/v1'], [cf, 'https://api.cloudflare.com@evil.example/ai/v1'],
  ]) {
    assert.throws(() => assertProviderHost(p, url), (err) => err.code === 'egress_blocked', url);
  }
});

test('Cloudflare URL: built from the account id; any id with characters outside [a-f0-9] is refused before anything is sent', async () => {
  const url = await legBaseUrl(cf, stub(['cloudflare_account_id']));
  assert.equal(url, `https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}/ai/v1`);
  assert.equal(await legBaseUrl(groq, stub([])), 'https://api.groq.com/openai/v1', 'a leg with no account id keeps its fixed URL');
  const padded = { has: () => true, get: async () => `  ${ACCOUNT}\n` };
  assert.equal(await legBaseUrl(cf, padded), url, 'a pasted newline or space is trimmed');
  for (const bad of ['../../evil', `${ACCOUNT}/x`, ACCOUNT.toUpperCase(), 'g'.repeat(32), 'a'.repeat(31), 'a'.repeat(33), 'evil.example#', `${ACCOUNT}?x=1`, '%2e%2e']) {
    await assert.rejects(legBaseUrl(cf, { has: () => true, get: async () => bad }), (err) => {
      assert.equal(err.code, 'leg_setup_invalid', JSON.stringify(bad));
      assert.match(err.message, /account ID/i);
      assert.ok(!err.message.includes(bad), 'the bad value is not echoed');
      return true;
    }, JSON.stringify(bad));
  }
  await assert.rejects(legBaseUrl(cf, stub([])), (err) => err.code === 'missing_requirement' && /account ID/.test(err.message));
});

test('a leg with a second slot is usable only when both are stored', () => {
  assert.equal(legHasSecrets(groq, stub(['groq_api_key'])), true);
  assert.equal(legHasSecrets(groq, stub([])), false);
  assert.equal(legHasSecrets(cf, stub(['cloudflare_api_token'])), false);
  assert.equal(legHasSecrets(cf, stub(['cloudflare_account_id'])), false);
  assert.equal(legHasSecrets(cf, stub(['cloudflare_api_token', 'cloudflare_account_id'])), true);
});

test('Secrets: three AI slots in simple English, saying Free plan, no card, public work only', () => {
  for (const name of ['groq_api_key', 'cloudflare_api_token', 'cloudflare_account_id']) {
    const def = SECRET_DEFS[name];
    assert.ok(def, name);
    assert.equal(def.group, 'AI');
    assert.equal(def.internal, undefined, 'he pastes these himself');
    assert.ok(def.label.length > 8 && def.hint.length > 20);
  }
  assert.match(SECRET_DEFS.groq_api_key.hint, /Free plan/);
  assert.match(SECRET_DEFS.groq_api_key.hint, /no card/i);
  assert.match(SECRET_DEFS.groq_api_key.hint, /public work only/i);
  assert.match(SECRET_DEFS.cloudflare_api_token.hint, /public work only/i);
  assert.match(SECRET_DEFS.cloudflare_api_token.hint, /Workers AI/);
  assert.match(SECRET_DEFS.cloudflare_account_id.label, /account ID/i);
  assert.match(SECRET_DEFS.cloudflare_account_id.hint, /letters a-f and digits|a-f/);
});

test('Secrets: the list shows the three slots as saved or not, and never the value', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-secrets-'));
  try {
    const store = createSecretStore({ dir, platform: 'linux', log: null });
    const before = store.list().filter((s) => ['groq_api_key', 'cloudflare_api_token', 'cloudflare_account_id'].includes(s.name));
    assert.equal(before.length, 3);
    assert.ok(before.every((s) => s.configured === false && s.group === 'AI'));
    await store.set('groq_api_key', 'gsk_SECRETVALUE_should_never_be_listed');
    await store.set('cloudflare_api_token', 'CFTOKEN_should_never_be_listed_either');
    await store.set('cloudflare_account_id', ACCOUNT);
    const listed = JSON.stringify(store.list());
    assert.ok(!listed.includes('SECRETVALUE') && !listed.includes('CFTOKEN') && !listed.includes(ACCOUNT), 'no value in the list');
    const after = store.list().filter((s) => ['groq_api_key', 'cloudflare_api_token', 'cloudflare_account_id'].includes(s.name));
    assert.ok(after.every((s) => s.configured === true));
    assert.ok(Object.keys(after[0]).every((k) => ['name', 'label', 'group', 'hint', 'internal', 'configured', 'updatedAt', 'scheme'].includes(k)));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('settings: defaults add a Groq and a Cloudflare model; the order, picks and main AI are unchanged', () => {
  const ai = defaultSettings().ai;
  assert.equal(ai.fallbackModels.groq, 'openai/gpt-oss-120b');
  assert.equal(ai.fallbackModels.cloudflare, '@cf/openai/gpt-oss-120b');
  assert.deepEqual(ai.fallbackChain, ['gemini', 'openrouter']);
  assert.equal(ai.provider, 'template');
  assert.ok(Object.values(ai.taskProviders).every((v) => v === 'gemini'));
});

test('settings saved before this change (no Groq / Cloudflare model) still load, with the defaults', () => {
  const db = freshDb();
  const stored = { ai: { fallbackChain: ['openrouter', 'gemini'], fallbackModels: { gemini: 'gemini-3.7-flash', openrouter: 'google/gemma-4-31b-it:free' } } };
  db.run("INSERT INTO settings (key, value_json, updated_at) VALUES ('app', ?, ?)", JSON.stringify(stored), nowIso());
  const s = getSettings(db);
  assert.equal(s.ai.fallbackModels.gemini, 'gemini-3.7-flash');
  assert.equal(s.ai.fallbackModels.groq, 'openai/gpt-oss-120b');
  assert.equal(s.ai.fallbackModels.cloudflare, '@cf/openai/gpt-oss-120b');
  assert.deepEqual(s.ai.fallbackChain, ['openrouter', 'gemini']);
});

test('settings: the Groq and Cloudflare model fields take only their own allow-list', () => {
  const db = freshDb();
  const s = settingsFor(db, { ai: { fallbackModels: { groq: 'qwen/qwen3.8-27b', cloudflare: '@cf/meta/llama-3.3-70b-instruct-fp8-fast' } } });
  assert.equal(s.ai.fallbackModels.groq, 'qwen/qwen3.8-27b');
  assert.equal(s.ai.fallbackModels.cloudflare, '@cf/meta/llama-3.3-70b-instruct-fp8-fast');
  for (const patch of [{ groq: 'llama-3.3-70b-versatile' }, { groq: '' }, { cloudflare: '@cf/moonshotai/kimi-k2.6' }, { cloudflare: 'openai/gpt-oss-120b' }, { groq: '@cf/openai/gpt-oss-120b' }]) {
    assert.throws(() => updateSettings(db, { ai: { fallbackModels: patch } }), (err) => {
      assert.equal(err.status, 422);
      assert.match(JSON.stringify(err.details), /free list/);
      return true;
    }, JSON.stringify(patch));
  }
});

test('settings: both legs can join the fallback order and be picked for public tasks only', () => {
  const db = freshDb();
  const s = settingsFor(db, { ai: { fallbackChain: ['gemini', 'openrouter', 'groq', 'cloudflare'], taskProviders: { script: 'groq', ideas: 'cloudflare', extract: 'groq', imagepost: 'cloudflare' } } });
  assert.deepEqual(s.ai.fallbackChain, ['gemini', 'openrouter', 'groq', 'cloudflare']);
  assert.equal(s.ai.taskProviders.script, 'groq');
  for (const task of ['scene', 'comments']) {
    for (const leg of ['groq', 'cloudflare']) {
      assert.throws(() => updateSettings(db, { ai: { taskProviders: { [task]: leg } } }), (err) => err.status === 422, `${task} ${leg}`);
    }
  }
});

test('the whole order of six ids is allowed, a repeated one is not', () => {
  const db = freshDb();
  assert.throws(() => updateSettings(db, { ai: { fallbackChain: ['groq', 'groq'] } }), (err) => err.status === 422);
  assert.deepEqual(settingsFor(db, { ai: { fallbackChain: ['groq'] } }).ai.fallbackChain, ['groq']);
});
