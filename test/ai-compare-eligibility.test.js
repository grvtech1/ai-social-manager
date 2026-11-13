// "AI muqabla": which free AIs may take part in a compare, and why the others may not. Pure: no network.
// The contestants are the app's free legs: Gemini and OpenRouter ":free" (AgentRouter is off: its terms forbid content).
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

test('the contestants are Gemini and OpenRouter, each with its model; never AgentRouter', () => {
  assert.deepEqual([...COMPARE_PROVIDERS], ['gemini', 'openrouter']);
  const settings = settingsFor(freshDb());
  const list = compareCandidates({ settings, secrets: fakeSecrets(ALL), task: 'script', privacyClass: 'public' });
  assert.deepEqual(list.map((c) => c.id), ['gemini', 'openrouter']);
  const c = byId(list);
  assert.equal(c.gemini.eligible && c.openrouter.eligible, true);
  assert.equal(c.gemini.model, 'gemini-4-hydrogen');
  assert.match(c.openrouter.model, /:free$/);
  assert.equal(c.gemini.name, 'Gemini');
});

test('a missing key shows "no key", not an error', () => {
  const settings = settingsFor(freshDb());
  const c = byId(compareCandidates({ settings, secrets: fakeSecrets(['gemini_api_key']), task: 'script', privacyClass: 'public' }));
  assert.equal(c.openrouter.eligible, false);
  assert.equal(c.openrouter.why, 'no key');
  assert.equal(c.openrouter.whyCode, 'no_key');
});

test('private work and the private tasks (comments, scene) may use both Gemini and OpenRouter', () => {
  const settings = settingsFor(freshDb());
  for (const [task, privacyClass] of [['script', 'private'], ['comments', 'public'], ['scene', 'private']]) {
    const c = byId(compareCandidates({ settings, secrets: fakeSecrets(ALL), task, privacyClass }));
    assert.equal(c.gemini.eligible && c.openrouter.eligible, true, task);
    assert.equal(c.agentrouter, undefined, task);
  }
});

test('an open circuit is "busy / unavailable" (skipped, not a loss); a spent Gemini day is "free daily quota used up"', () => {
  const settings = settingsFor(freshDb());
  for (let i = 0; i < 3; i += 1) recordFailure('openrouter');
  recordProviderHealth('gemini', { status: 'quota', resetAt: new Date(Date.now() + 3_600_000).toISOString() });
  const c = byId(compareCandidates({ settings, secrets: fakeSecrets(ALL), task: 'script', privacyClass: 'public' }));
  assert.equal(c.openrouter.whyCode, 'busy');
  assert.match(c.openrouter.why, /busy \/ unavailable/);
  assert.equal(c.gemini.whyCode, 'quota');
  assert.match(c.gemini.why, /free daily quota/);
});

test('a Gemini quota that has already reset does not block it', () => {
  const settings = settingsFor(freshDb());
  recordProviderHealth('gemini', { status: 'quota', resetAt: new Date(Date.now() - 60_000).toISOString() });
  assert.equal(byId(compareCandidates({ settings, secrets: fakeSecrets(ALL), task: 'script', privacyClass: 'public' })).gemini.eligible, true);
});

test('a paid model is refused, and a billed Gemini key does not take part ($0 rule): no compare', () => {
  const base = settingsFor(freshDb());
  const settings = { ...base, ai: { ...base.ai, gemini: { ...base.ai.gemini, freeTier: false }, fallbackModels: { ...base.ai.fallbackModels, openrouter: 'openai/gpt-6' } } };
  const c = byId(compareCandidates({ settings, secrets: fakeSecrets(ALL), task: 'script', privacyClass: 'public' }));
  assert.equal(c.openrouter.whyCode, 'paid');
  assert.equal(c.gemini.whyCode, 'billed');
  assert.equal(comparePlan({ settings, secrets: fakeSecrets(ALL), task: 'script', privacyClass: 'public' }).canRun, false);
});

test('free AI switched off: no compare', () => {
  const settings = settingsFor(freshDb(), { ai: { freeFallbacks: false } });
  const plan = comparePlan({ settings, secrets: fakeSecrets(ALL), task: 'script', privacyClass: 'public' });
  assert.equal(plan.canRun, false);
  assert.match(plan.why, /Free AI is off/);
});

test('the plan says how many calls one compare makes (and how many from Gemini\'s free quota), at $0', () => {
  const settings = settingsFor(freshDb());
  const plan = comparePlan({ settings, secrets: fakeSecrets(ALL), task: 'script', privacyClass: 'public', extraCalls: 2 });
  assert.equal(plan.canRun, true);
  assert.equal(plan.calls, 2);
  assert.equal(plan.geminiCalls, 1);
  assert.equal(plan.usd, 0);
  assert.match(plan.summary, /2 AI calls/);
  assert.match(plan.summary, /\$0/);
  assert.match(plan.summary, /Gemini/);
  assert.match(plan.summary, /\+2/);
});

test('fewer than two eligible AIs: the compare is refused with the reason', () => {
  const settings = settingsFor(freshDb());
  const plan = comparePlan({ settings, secrets: fakeSecrets(['gemini_api_key', 'agentrouter_api_key']), task: 'script', privacyClass: 'public' });
  assert.equal(plan.canRun, false);
  assert.match(plan.why, /At least 2 free AIs/);
});

test('a task without a compare is refused', () => {
  const settings = settingsFor(freshDb());
  assert.throws(() => comparePlan({ settings, secrets: fakeSecrets(ALL), task: 'edit_chat', privacyClass: 'public' }), (err) => err.status === 422);
});
