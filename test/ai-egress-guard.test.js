// Privacy classes and host checks (src/ai/egress-guard.js). Pure functions: no network, no secrets, no DB.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PRIVACY, PUBLIC_TASKS, resolvePrivacyClass, providerAllows, assertProviderAllowed, assertProviderHost,
  assertMainAiHost, assertNoFeedbackText,
} from '../src/ai/egress-guard.js';
import { providerById } from '../src/ai/provider-registry.js';
import { untrusted } from '../src/ai/llm.js';

const agentrouter = providerById('agentrouter');
const openrouter = providerById('openrouter');
const gemini = providerById('gemini');
const plain = { system: 'Write a short explainer.', user: 'TOPIC: what is RAG' };

test('the public tasks are exactly the ones he named: research summaries, ideas, scripts, image posts', () => {
  assert.deepEqual([...PUBLIC_TASKS].sort(), ['extract', 'ideas', 'imagepost', 'script']);
  assert.ok(Object.isFrozen(PUBLIC_TASKS));
});

test('a call is public only when its call site says "public" for a public task', () => {
  assert.equal(resolvePrivacyClass({ task: 'script', privacyClass: 'public', ...plain }), PRIVACY.PUBLIC);
  assert.equal(resolvePrivacyClass({ task: 'extract', privacyClass: 'public', ...plain }), PRIVACY.PUBLIC);
});

test('no class given means private (fail closed), even for a public task', () => {
  assert.equal(resolvePrivacyClass({ task: 'script', ...plain }), PRIVACY.PRIVATE);
  assert.equal(resolvePrivacyClass({ task: 'script', privacyClass: null, ...plain }), PRIVACY.PRIVATE);
  assert.equal(resolvePrivacyClass({ task: 'script', privacyClass: 'PUBLIC', ...plain }), PRIVACY.PRIVATE, 'only the exact value counts');
});

test('a private task stays private even when the call site claims "public"', () => {
  for (const task of ['comments', 'edit_chat', 'take_review', 'storyboard', 'scene', undefined, null, '']) {
    assert.equal(resolvePrivacyClass({ task, privacyClass: 'public', ...plain }), PRIVACY.PRIVATE, String(task));
  }
});

test('private data in the prompt makes a public task private: comments, his requests, takes, feedback', () => {
  const cases = [
    untrusted('comment', { platform: 'youtube' }, 'bhai next video on agents'),
    untrusted('request', {}, 'point 3 full screen'),
    untrusted('attempt', { take: 1 }, 'aaj hum baat karenge'),
    untrusted('feedback', {}, 'hook weak tha'),
    'EDITOR REQUEST (from the channel owner): make it shorter',
    'OWNER REQUEST: mention my course',
  ];
  for (const marker of cases) {
    assert.equal(resolvePrivacyClass({ task: 'ideas', privacyClass: 'public', system: 's', user: `x\n${marker}` }), PRIVACY.PRIVATE, marker.slice(0, 30));
    assert.equal(resolvePrivacyClass({ task: 'ideas', privacyClass: 'public', system: marker, user: 'u' }), PRIVACY.PRIVATE, `system: ${marker.slice(0, 30)}`);
  }
});

test('public research tags (source, evidence, topic, titles, claims) keep a public task public', () => {
  const user = [untrusted('source', { id: 's1' }, 'OpenAI released X'), untrusted('evidence', { id: 'e' }, 'quote'), untrusted('topic', {}, 'RAG'),
    untrusted('titles', {}, '- old'), untrusted('claims', {}, '[]'), untrusted('recent_posts', {}, '- a')].join('\n');
  assert.equal(resolvePrivacyClass({ task: 'imagepost', privacyClass: 'public', system: 's', user }), PRIVACY.PUBLIC);
});

test('AgentRouter takes public calls only; Gemini and OpenRouter take both', () => {
  assert.equal(providerAllows(agentrouter, PRIVACY.PUBLIC), true);
  assert.equal(providerAllows(agentrouter, PRIVACY.PRIVATE), false);
  assert.equal(providerAllows(agentrouter, undefined), false);
  for (const p of [gemini, openrouter]) {
    assert.equal(providerAllows(p, PRIVACY.PUBLIC), true);
    assert.equal(providerAllows(p, PRIVACY.PRIVATE), true);
  }
  assert.doesNotThrow(() => assertProviderAllowed(agentrouter, PRIVACY.PUBLIC));
  assert.throws(() => assertProviderAllowed(agentrouter, PRIVACY.PRIVATE), (err) => {
    assert.equal(err.code, 'egress_blocked');
    assert.equal(err.status, 412);
    assert.match(err.message, /AgentRouter/);
    assert.match(err.message, /public/);
    return true;
  });
});

test('each provider host is allowed only for that provider, over https', () => {
  assert.doesNotThrow(() => assertProviderHost(openrouter, 'https://openrouter.ai/api/v1/chat/completions'));
  assert.doesNotThrow(() => assertProviderHost(agentrouter, 'https://agentrouter.org/v1/chat/completions'));
  assert.doesNotThrow(() => assertProviderHost(gemini, 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions'));
  const wrong = [
    [openrouter, 'https://agentrouter.org/v1'],
    [agentrouter, 'https://openrouter.ai/api/v1'],
    [gemini, 'https://openrouter.ai/api/v1'],
    [agentrouter, 'https://ps.air-outer.com/v1'], // its backup domain is not this provider's host
    [openrouter, 'http://openrouter.ai/api/v1'],
    [openrouter, 'https://openrouter.ai.evil.example/api/v1'],
    [openrouter, 'https://evil.example/?u=https://openrouter.ai'],
    [openrouter, 'not a url'],
  ];
  for (const [p, url] of wrong) {
    assert.throws(() => assertProviderHost(p, url), (err) => err.code === 'egress_blocked', `${p.id} → ${url}`);
  }
});

test('the main AI may not point at a public-only relay (it gets private tasks too)', () => {
  assert.throws(() => assertMainAiHost('https://agentrouter.org/v1'), (err) => err.code === 'egress_blocked');
  assert.throws(() => assertMainAiHost('https://AgentRouter.org/v1/'), (err) => err.code === 'egress_blocked');
  assert.throws(() => assertMainAiHost('https://ps.air-outer.com/v1'), (err) => err.code === 'egress_blocked', 'its backup domain too');
  assert.doesNotThrow(() => assertMainAiHost('https://api.openai.com/v1'));
  assert.doesNotThrow(() => assertMainAiHost('https://openrouter.ai/api/v1'));
  assert.doesNotThrow(() => assertMainAiHost('http://127.0.0.1:11434/v1'));
});

test('feedback-wrapped text never goes to any AI', () => {
  assert.throws(() => assertNoFeedbackText('s', untrusted('feedback', {}, 'too fast')), (err) => {
    assert.equal(err.code, 'egress_blocked');
    assert.equal(err.status, 412);
    return true;
  });
  assert.doesNotThrow(() => assertNoFeedbackText('s', untrusted('source', {}, 'x')));
  assert.doesNotThrow(() => assertNoFeedbackText(null, undefined));
});
