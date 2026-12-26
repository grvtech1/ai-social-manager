// Setup → AI model lists come from each provider, asked with your own key (no real network here).
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { clearModelCache, listModels } from '../src/ai/models.js';

// The Anthropic SDK reads ANTHROPIC_BASE_URL; a shell that sets it (Claude Code does) would send the fake calls
// elsewhere. The app itself never sets it, so the test clears it rather than the app pinning a host.
delete process.env.ANTHROPIC_BASE_URL;

const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const secretsWith = (have) => ({ has: (n) => Object.hasOwn(have, n), get: async (n) => have[n] ?? null });

function fakeFetch(routes) {
  const calls = [];
  const fn = async (url, opts = {}) => {
    const u = String(url);
    calls.push({ url: u, headers: opts.headers });
    for (const [pat, reply] of routes) if (u.includes(pat)) return reply();
    throw new Error(`unexpected ${u}`);
  };
  fn.calls = calls;
  return fn;
}

test('OpenAI: only the chat models your key lists, newest first; GPT-6 is not offered when the key does not have it', async () => {
  clearModelCache();
  const settings = settingsFor(freshDb());
  const fetchImpl = fakeFetch([['api.openai.com/v1/models', () => json(200, { data: ['gpt-5.4', 'gpt-5.5', 'whisper-1', 'gpt-4o-audio-preview', 'text-embedding-3-small', 'gpt-5.5-pro', 'dall-e-3'].map((id) => ({ id })) })]]);
  const r = await listModels({ provider: 'openai', secrets: secretsWith({ openai_api_key: 'sk-secret' }), settings, fetchImpl });
  assert.equal(r.source, 'live');
  assert.deepEqual(r.models.map((m) => m.id), ['gpt-5.5', 'gpt-5.5-pro', 'gpt-5.4']);
  assert.ok(!r.models.some((m) => m.id === 'gpt-6'));
  assert.match(fetchImpl.calls[0].headers.Authorization, /^Bearer sk-secret$/);
});

test('Gemini: text models that can write (generateContent), without image, speech or embedding models', async () => {
  clearModelCache();
  const settings = settingsFor(freshDb());
  const model = (name, methods = ['generateContent']) => ({ name: `models/${name}`, supportedGenerationMethods: methods });
  const fetchImpl = fakeFetch([['generativelanguage.googleapis.com/v1beta/models', () => json(200, { models: [model('gemini-3.7-flash'), model('gemini-3.8-flash'), model('gemini-3.1-flash-image'), model('gemini-2.5-flash-preview-tts'), model('text-embedding-004', ['embedContent']), model('gemini-3.1-pro-preview')] })]]);
  const r = await listModels({ provider: 'gemini', secrets: secretsWith({ gemini_api_key: 'g-key' }), settings, fetchImpl });
  assert.deepEqual(r.models.map((m) => m.id), ['gemini-3.8-flash', 'gemini-3.7-flash', 'gemini-3.1-pro-preview']);
  assert.equal(fetchImpl.calls[0].headers['x-goog-api-key'], 'g-key');
});

test('Claude: the Anthropic models list, each with its known price', async () => {
  clearModelCache();
  const settings = settingsFor(freshDb());
  const fetchImpl = fakeFetch([['api.anthropic.com/v1/models', () => json(200, { data: [{ type: 'model', id: 'claude-sonnet-5-5', display_name: 'Claude Sonnet 5.5', created_at: '2026-01-01T00:00:00Z' }, { type: 'model', id: 'claude-opus-5-5', display_name: 'Claude Opus 5.5', created_at: '2026-01-01T00:00:00Z' }], has_more: false, first_id: 'a', last_id: 'b' })]]);
  const r = await listModels({ provider: 'anthropic', secrets: secretsWith({ anthropic_api_key: 'ant-key' }), settings, fetchImpl });
  assert.equal(r.source, 'live');
  assert.deepEqual(r.models.map((m) => m.id).sort(), ['claude-opus-5-5', 'claude-sonnet-5-5']);
  // The prices are the ones in config/pricing.json.
  assert.deepEqual(r.models.find((m) => m.id === 'claude-opus-5-5').price, { inputPerMTok: 4, outputPerMTok: 20 });
  assert.deepEqual(r.models.find((m) => m.id === 'claude-sonnet-5-5').price, { inputPerMTok: 2, outputPerMTok: 10 });
});

test('no key → the app\'s own list, said plainly; a provider error never echoes the key', async () => {
  clearModelCache();
  const settings = settingsFor(freshDb());
  const none = await listModels({ provider: 'anthropic', secrets: secretsWith({}), settings, fetchImpl: () => assert.fail('no call without a key') });
  assert.equal(none.source, 'built-in');
  assert.equal(none.keySet, false);
  assert.ok(none.models.some((m) => m.id === 'claude-opus-5-5'));
  assert.match(none.note, /No API key/);

  const fetchImpl = fakeFetch([['api.openai.com', () => json(401, { error: { message: 'Incorrect API key provided: sk-leaky' } })]]);
  const bad = await listModels({ provider: 'openai', secrets: secretsWith({ openai_api_key: 'sk-leaky' }), settings, fetchImpl });
  assert.equal(bad.source, 'built-in');
  assert.doesNotMatch(bad.note, /sk-leaky/);
  assert.match(bad.note, /\[key\]/);
  await assert.rejects(listModels({ provider: 'mistral', secrets: secretsWith({}), settings }), /provider must be/);
});

test('the list is asked once per 15 minutes unless refreshed', async () => {
  clearModelCache();
  const settings = settingsFor(freshDb());
  const fetchImpl = fakeFetch([['api.openai.com/v1/models', () => json(200, { data: [{ id: 'gpt-5.5' }] })]]);
  const secrets = secretsWith({ openai_api_key: 'sk' });
  await listModels({ provider: 'openai', secrets, settings, fetchImpl });
  await listModels({ provider: 'openai', secrets, settings, fetchImpl });
  assert.equal(fetchImpl.calls.length, 1);
  await listModels({ provider: 'openai', secrets, settings, fetchImpl, refresh: true });
  assert.equal(fetchImpl.calls.length, 2);
});

test('newest first even past .9: gemini-3.10 before gemini-3.9; Gemini free-tier models show $0', async () => {
  clearModelCache();
  const settings = settingsFor(freshDb());
  const m = (name) => ({ name: `models/${name}`, supportedGenerationMethods: ['generateContent'] });
  const fetchImpl = fakeFetch([['generativelanguage.googleapis.com', () => json(200, { models: [m('gemini-3.9-flash'), m('gemini-3.10-flash'), m('gemini-2.5-pro')] })]]);
  const r = await listModels({ provider: 'gemini', secrets: secretsWith({ gemini_api_key: 'g' }), settings, fetchImpl });
  assert.deepEqual(r.models.map((x) => x.id), ['gemini-3.10-flash', 'gemini-3.9-flash', 'gemini-2.5-pro']);
  assert.equal(r.models[0].price.freeTier, true);
});

test('a dated snapshot is not newer than its family: GPT-6 first, gpt-5.5 above gpt-5-pro-2025-10-06', async () => {
  clearModelCache();
  const settings = settingsFor(freshDb());
  const ids = ['gpt-5-pro-2025-10-06', 'gpt-5.5', 'gpt-6-sol', 'gpt-5-pro', 'gpt-6.1-sol', 'gpt-5.5-2026-04-23'];
  const fetchImpl = fakeFetch([['api.openai.com/v1/models', () => json(200, { data: ids.map((id) => ({ id })) })]]);
  const r = await listModels({ provider: 'openai', secrets: secretsWith({ openai_api_key: 'sk' }), settings, fetchImpl });
  assert.deepEqual(r.models.map((m) => m.id), ['gpt-6.1-sol', 'gpt-6-sol', 'gpt-5.5', 'gpt-5.5-2026-04-23', 'gpt-5-pro', 'gpt-5-pro-2025-10-06']);
});

test('the Gemini offline list (no key or no network): only free models that are not retired, none below 3.8 Flash (his 11 Nov quality rule)', async () => {
  // ai.google.dev/gemini-api/docs/deprecations, read 15 Nov 2026: 2.5 Pro and 2.5 Flash change on 1 Dec 2026, 3.7 Flash routes to 3.8 Flash,
  // 3.5 Flash routes to 3.6 Flash; the pricing page lists no free tier for 3.1 Pro Preview.
  clearModelCache();
  const settings = settingsFor(freshDb());
  const r = await listModels({ provider: 'gemini', secrets: secretsWith({}), settings, fetchImpl: () => assert.fail('no call without a key') });
  assert.equal(r.source, 'built-in');
  assert.deepEqual(r.models.map((m) => m.id), ['gemini-helium', 'gemini-4-hydrogen', 'gemini-3.8-flash']);
});

test('Gemini Helium has no number in its name and still stands first, marked as the newest; the saved choice stays Hydrogen', async () => {
  clearModelCache();
  const settings = settingsFor(freshDb());
  const names = ['gemini-3.5-flash-lite', 'gemini-3.8-flash', 'gemini-helium', 'gemini-4-hydrogen'];
  const fetchImpl = fakeFetch([['generativelanguage.googleapis.com', () => json(200, { models: names.map((n) => ({ name: `models/${n}`, supportedGenerationMethods: ['generateContent'] })) })]]);
  const r = await listModels({ provider: 'gemini', secrets: secretsWith({ gemini_api_key: 'AIza-test' }), settings, fetchImpl });
  assert.deepEqual(r.models.map((m) => m.id), ['gemini-helium', 'gemini-4-hydrogen', 'gemini-3.8-flash', 'gemini-3.5-flash-lite']);
  assert.deepEqual(r.models.filter((m) => m.newest).map((m) => m.id), ['gemini-helium']);
  assert.equal(settings.ai.gemini.model, 'gemini-4-hydrogen');
  assert.equal(settings.ai.fallbackModels.gemini, 'gemini-4-hydrogen');
});
