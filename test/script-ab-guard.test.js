// The A/B harness may only call free models (the owner's zero-spend rule). Guard: scripts/eval/script-ab-guard.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { FREE_LEGS, planForLegs, assertFreeOnlyPlan, DEFAULT_LEGS } from '../scripts/eval/script-ab-guard.mjs';
import { providerById } from '../src/ai/provider-registry.js';

const refused = (fn) => assert.throws(fn, (err) => err.code === 'free_only_refused');

test('the default plan is the free OpenRouter models and passes the guard', () => {
  assert.deepEqual(DEFAULT_LEGS, ['openrouter']);
  const plan = planForLegs(DEFAULT_LEGS);
  assert.ok(plan.length >= 1);
  assert.ok(plan.every((p) => p.provider === 'openrouter' && p.model.endsWith(':free')));
  assert.doesNotThrow(() => assertFreeOnlyPlan(plan));
});

test('only the app\'s free legs exist for the harness', () => {
  // Cloudflare is left out: its free allowance is counted in Neurons by the app's own budget code, which the harness does not run.
  assert.deepEqual([...FREE_LEGS].sort(), ['gemini', 'groq', 'openrouter']);
});

test('an OpenRouter id that is not ":free" is refused (assertFreeModel)', () => {
  refused(() => assertFreeOnlyPlan([{ provider: 'openrouter', model: 'openai/gpt-5' }]));
  refused(() => assertFreeOnlyPlan([{ provider: 'openrouter', model: 'nvidia/some-model:free-extra' }]));
});

test('one paid model anywhere in the plan refuses the whole plan', () => {
  const good = planForLegs(['openrouter']);
  refused(() => assertFreeOnlyPlan([...good, { provider: 'openrouter', model: 'vendor/paid-model' }]));
});

test('paid or off providers are refused: the main AI, GitHub Models, AgentRouter, unknown names', () => {
  for (const provider of ['anthropic', 'openai', 'openaiCompatible', 'github_models', 'agentrouter', 'template', 'local', 'nope']) {
    refused(() => assertFreeOnlyPlan([{ provider, model: 'whatever:free' }]));
  }
});

test('Groq takes only its allow-listed ids; Cloudflare is not a harness leg', () => {
  assert.doesNotThrow(() => assertFreeOnlyPlan(planForLegs(['groq'])));
  refused(() => assertFreeOnlyPlan([{ provider: 'groq', model: 'some/other-model' }]));
  refused(() => assertFreeOnlyPlan([{ provider: 'cloudflare', model: '@cf/openai/gpt-oss-120b' }]));
  refused(() => planForLegs(['cloudflare']));
});

test('Gemini is refused unless the free key is confirmed, and then only its listed models', () => {
  const plan = planForLegs(['gemini']);
  refused(() => assertFreeOnlyPlan(plan));
  assert.doesNotThrow(() => assertFreeOnlyPlan(plan, { geminiFreeKey: true }));
  refused(() => assertFreeOnlyPlan([{ provider: 'gemini', model: 'gemini-pro-paid-tier' }], { geminiFreeKey: true }));
  assert.deepEqual(plan.map((p) => p.model), [providerById('gemini').defaultModel, ...providerById('gemini').backupModels]);
});

test('an empty plan, a missing model or a non-array is refused', () => {
  refused(() => assertFreeOnlyPlan([]));
  refused(() => assertFreeOnlyPlan([{ provider: 'openrouter' }]));
  refused(() => assertFreeOnlyPlan(null));
});

test('planForLegs refuses a leg that is not free', () => {
  refused(() => planForLegs(['anthropic']));
  assert.throws(() => planForLegs([]), (err) => err.code === 'free_only_refused');
});

test('the refusal message is plain and names the model', () => {
  assert.throws(() => assertFreeOnlyPlan([{ provider: 'openrouter', model: 'vendor/paid-model' }]), /vendor\/paid-model/);
});
