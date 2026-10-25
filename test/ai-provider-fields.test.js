// Settings → AI fields for the free legs (public/js/views/ai-provider-fields.js): pure data, no DOM.
import test from 'node:test';
import assert from 'node:assert/strict';
import { AI_PROVIDER_FIELDS } from '../public/js/views/ai-provider-fields.js';
import { defaultSettings, settingsSchema } from '../src/core/settings.js';

const get = (obj, path) => path.split('.').reduce((o, k) => o?.[k], obj);
const byPath = Object.fromEntries(AI_PROVIDER_FIELDS.map((f) => [f[0], f]));
const values = (f) => f[4].map((o) => o.value);

test('every field points at a real setting', () => {
  const defaults = defaultSettings();
  for (const [path] of AI_PROVIDER_FIELDS) assert.notEqual(get(defaults, path), undefined, path);
});

test('the fallback order, both leg models and every task are in Settings → AI', () => {
  for (const path of ['ai.freeFallbacks', 'ai.fallbackChain', 'ai.fallbackModels.openrouter', 'ai.fallbackModels.agentrouter',
    'ai.taskProviders.ideas', 'ai.taskProviders.extract', 'ai.taskProviders.script', 'ai.taskProviders.imagepost', 'ai.taskProviders.scene', 'ai.taskProviders.comments']) {
    assert.ok(byPath[path], `missing field ${path}`);
  }
  assert.equal(byPath['ai.fallbackChain'][2], 'lines');
});

test('the task choices match what the settings accept; AgentRouter only for public tasks', () => {
  const shape = settingsSchema.shape.ai.shape.taskProviders.shape;
  for (const task of Object.keys(shape)) {
    const f = byPath[`ai.taskProviders.${task}`];
    assert.equal(f[2], 'select');
    assert.deepEqual([...values(f)].sort(), [...shape[task].options].sort(), task);
    assert.equal(values(f)[0], 'auto', 'Gemini stays the default route: auto first');
  }
  assert.equal(values(byPath['ai.taskProviders.comments']).includes('agentrouter'), false);
  assert.equal(values(byPath['ai.taskProviders.scene']).includes('agentrouter'), false);
});

test('the Hinglish labels say AgentRouter is a third-party relay and data goes through its server', () => {
  const option = byPath['ai.taskProviders.script'][4].find((o) => o.value === 'agentrouter');
  assert.match(option.label, /third-party relay/);
  assert.match(option.label, /data unke server se hoke jaata hai/);
  assert.match(byPath['ai.fallbackChain'][3], /data unke server se hoke jaata hai/);
  assert.match(byPath['ai.fallbackModels.openrouter'][1], /:free/);
});

test('the field list is frozen', () => {
  assert.ok(Object.isFrozen(AI_PROVIDER_FIELDS));
});
