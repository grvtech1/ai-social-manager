// The real model function of the harness, tested with a FAKE transport and fake secrets: no network, no keys.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createLiveCall } from '../scripts/eval/script-ab-live.mjs';
import { planForLegs } from '../scripts/eval/script-ab-guard.mjs';
import { providerById } from '../src/ai/provider-registry.js';

const request = { system: 'sys', user: 'usr', schema: { fake: true }, schemaName: 'script.v1', arm: 'A', caseId: 'c1' };
const fakeSecrets = (map = { openrouter_api_key: 'KEY-OR', groq_api_key: 'KEY-GROQ', gemini_api_key: 'KEY-GEM' }) => ({ get: async (name) => map[name] ?? null, has: (name) => name in map });
const busy = (status) => Object.assign(new Error(`HTTP ${status}`), { status, retryable: true });

test('refuses at creation when the plan holds a paid model', () => {
  assert.throws(() => createLiveCall({ plan: [{ provider: 'openrouter', model: 'vendor/paid-model' }], secrets: fakeSecrets(), structured: async () => { throw new Error('must not be called'); } }), (e) => e.code === 'free_only_refused');
});

test('refuses Gemini at creation unless the free key is confirmed', () => {
  const plan = planForLegs(['gemini']);
  assert.throws(() => createLiveCall({ plan, secrets: fakeSecrets(), structured: async () => ({}) }), (e) => e.code === 'free_only_refused');
  assert.doesNotThrow(() => createLiveCall({ plan, secrets: fakeSecrets(), geminiFreeKey: true, structured: async () => ({}) }));
});

test('sends the first free model with that leg\'s own key and URL, and returns provider and model', async () => {
  const sent = [];
  const structured = async (args) => { sent.push(args); return { data: { ok: 1 }, model: args.model, usage: {} }; };
  const call = createLiveCall({ plan: planForLegs(['openrouter']), secrets: fakeSecrets(), structured });
  const out = await call(request);
  const or = providerById('openrouter');
  assert.equal(sent.length, 1);
  assert.equal(sent[0].apiKey, 'KEY-OR');
  assert.equal(sent[0].baseUrl, or.baseUrl);
  assert.equal(sent[0].model, or.defaultModel);
  assert.equal(sent[0].system, 'sys');
  assert.deepEqual(out, { data: { ok: 1 }, provider: 'openrouter', model: or.defaultModel });
});

test('steps down to the next free model when one is busy, rate-limited or retired', async () => {
  for (const status of [429, 503, 404]) {
    const tried = [];
    const structured = async (args) => {
      tried.push(args.model);
      if (tried.length === 1) throw busy(status);
      return { data: {}, model: args.model };
    };
    const call = createLiveCall({ plan: planForLegs(['openrouter']), secrets: fakeSecrets(), structured });
    const out = await call(request);
    assert.equal(tried.length, 2);
    assert.equal(out.model, tried[1]);
    assert.notEqual(tried[0], tried[1]);
  }
});

test('when every model is busy the last error is thrown (the runner then retries or skips)', async () => {
  const plan = planForLegs(['openrouter']);
  let n = 0;
  const call = createLiveCall({ plan, secrets: fakeSecrets(), structured: async () => { n += 1; throw busy(503); } });
  await assert.rejects(call(request), (e) => e.status === 503);
  assert.equal(n, plan.length);
});

test('a rejected key stops at once and does not try other models', async () => {
  let n = 0;
  const call = createLiveCall({ plan: planForLegs(['openrouter']), secrets: fakeSecrets(), structured: async () => { n += 1; throw Object.assign(new Error('The provider rejected the API key'), { code: 'missing_requirement' }); } });
  await assert.rejects(call(request), /rejected/);
  assert.equal(n, 1);
});

test('a leg with no stored key is skipped; with no key anywhere the error is plain', async () => {
  let n = 0;
  const call = createLiveCall({ plan: planForLegs(['openrouter']), secrets: fakeSecrets({}), structured: async () => { n += 1; return { data: {} }; } });
  await assert.rejects(call(request), /no key|not stored/i);
  assert.equal(n, 0);
});

test('with two legs, a leg without a key is passed over and the next leg answers', async () => {
  const sent = [];
  const call = createLiveCall({ plan: planForLegs(['groq', 'openrouter']), secrets: fakeSecrets({ openrouter_api_key: 'KEY-OR' }), structured: async (a) => { sent.push(a.baseUrl); return { data: {}, model: a.model }; } });
  const out = await call(request);
  assert.equal(out.provider, 'openrouter');
  assert.deepEqual(sent, [providerById('openrouter').baseUrl]);
});

test('a daily-quota answer drops that leg for the rest of the run', async () => {
  let groqCalls = 0;
  const structured = async (a) => {
    if (a.baseUrl === providerById('groq').baseUrl) { groqCalls += 1; throw Object.assign(new Error('daily quota spent'), { code: 'ai_quota' }); }
    return { data: {}, model: a.model };
  };
  const call = createLiveCall({ plan: planForLegs(['groq', 'openrouter']), secrets: fakeSecrets(), structured });
  await call(request);
  await call(request);
  assert.equal(groqCalls, 1);
});
