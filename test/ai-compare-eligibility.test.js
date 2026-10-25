// "AI muqabla": which free AIs may take part in a compare, and why the others may not. Pure: no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { compareCandidates, comparePlan, COMPARE_PROVIDERS } from '../src/ai/compare.js';
import { recordFailure, resetAllCircuits } from '../src/ai/circuit-breaker.js';
import { clearProviderHealth, recordProviderHealth } from '../src/ai/provider-health.js';
import { fakeSecrets } from './ai-leg-helpers.js';

const ALL = ['gemini_api_key', 'openrouter_api_key', 'agentrouter_api_key'];
const byId = (list) => Object.fromEntries(list.map((c) => [c.id, c]));

test.beforeEach(() => { resetAllCircuits(); clearProviderHealth(); });

test('the three free AIs are the candidates, each with its model (AgentRouter: gpt-6.1-sol)', () => {
  assert.deepEqual([...COMPARE_PROVIDERS], ['gemini', 'openrouter', 'agentrouter']);
  const settings = settingsFor(freshDb());
  const c = byId(compareCandidates({ settings, secrets: fakeSecrets(ALL), task: 'script', privacyClass: 'public' }));
  assert.equal(c.gemini.eligible && c.openrouter.eligible && c.agentrouter.eligible, true);
  assert.equal(c.agentrouter.model, 'gpt-6.1-sol');
  assert.match(c.openrouter.model, /:free$/);
});

test('a missing key is "key nahi hai", not an error', () => {
  const settings = settingsFor(freshDb());
  const c = byId(compareCandidates({ settings, secrets: fakeSecrets(['gemini_api_key', 'openrouter_api_key']), task: 'script', privacyClass: 'public' }));
  assert.equal(c.agentrouter.eligible, false);
  assert.equal(c.agentrouter.why, 'key nahi hai');
  assert.equal(c.agentrouter.whyCode, 'no_key');
});

test('private work never lists AgentRouter as eligible', () => {
  const settings = settingsFor(freshDb());
  const c = byId(compareCandidates({ settings, secrets: fakeSecrets(ALL), task: 'script', privacyClass: 'private' }));
  assert.equal(c.agentrouter.eligible, false);
  assert.equal(c.agentrouter.whyCode, 'private');
  assert.equal(c.gemini.eligible, true);
});

test('comments and scene compares: Gemini and OpenRouter only, even if a caller says "public"', () => {
  const settings = settingsFor(freshDb());
  for (const task of ['comments', 'scene']) {
    const c = byId(compareCandidates({ settings, secrets: fakeSecrets(ALL), task, privacyClass: 'public' }));
    assert.equal(c.agentrouter.eligible, false, task);
    assert.equal(c.gemini.eligible && c.openrouter.eligible, true, task);
  }
});

test('an open circuit is "busy / abhi band" (skipped, not a loss); a spent Gemini day is "aaj ka free quota khatam"', () => {
  const settings = settingsFor(freshDb());
  for (let i = 0; i < 3; i += 1) recordFailure('openrouter');
  recordProviderHealth('gemini', { status: 'quota', resetAt: new Date(Date.now() + 3_600_000).toISOString() });
  const c = byId(compareCandidates({ settings, secrets: fakeSecrets(ALL), task: 'script', privacyClass: 'public' }));
  assert.equal(c.openrouter.whyCode, 'busy');
  assert.match(c.openrouter.why, /busy \/ abhi band/);
  assert.equal(c.gemini.whyCode, 'quota');
  assert.match(c.gemini.why, /quota khatam/);
});

test('a paid model is refused, and a billed Gemini key does not take part ($0 rule)', () => {
  const base = settingsFor(freshDb());
  const settings = { ...base, ai: { ...base.ai, gemini: { ...base.ai.gemini, freeTier: false }, fallbackModels: { ...base.ai.fallbackModels, openrouter: 'openai/gpt-6' } } };
  const c = byId(compareCandidates({ settings, secrets: fakeSecrets(ALL), task: 'script', privacyClass: 'public' }));
  assert.equal(c.openrouter.whyCode, 'paid');
  assert.equal(c.gemini.whyCode, 'billed');
  assert.equal(c.agentrouter.eligible, true);
});

test('free AI switched off: no compare', () => {
  const settings = settingsFor(freshDb(), { ai: { freeFallbacks: false } });
  const plan = comparePlan({ settings, secrets: fakeSecrets(ALL), task: 'script', privacyClass: 'public' });
  assert.equal(plan.canRun, false);
  assert.match(plan.why, /Free AI off/);
});

test('the plan says how many calls one compare makes (and how many from Gemini\'s free quota), at $0', () => {
  const settings = settingsFor(freshDb());
  const plan = comparePlan({ settings, secrets: fakeSecrets(ALL), task: 'script', privacyClass: 'public', extraCalls: 2 });
  assert.equal(plan.canRun, true);
  assert.equal(plan.calls, 3);
  assert.equal(plan.geminiCalls, 1);
  assert.equal(plan.usd, 0);
  assert.match(plan.summary, /3 AI calls/);
  assert.match(plan.summary, /\$0/);
  assert.match(plan.summary, /Gemini/);
  assert.match(plan.summary, /\+2/);
});

test('fewer than two eligible AIs: the compare is refused with the reason', () => {
  const settings = settingsFor(freshDb());
  const plan = comparePlan({ settings, secrets: fakeSecrets(['gemini_api_key']), task: 'script', privacyClass: 'public' });
  assert.equal(plan.canRun, false);
  assert.match(plan.why, /kam se kam 2/);
});

test('a task without a compare is refused', () => {
  const settings = settingsFor(freshDb());
  assert.throws(() => comparePlan({ settings, secrets: fakeSecrets(ALL), task: 'edit_chat', privacyClass: 'public' }), (err) => err.status === 400);
});
