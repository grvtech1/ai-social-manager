// Settings → AI fields for the free legs (public/js/views/ai-provider-fields.js): pure data, no DOM.
import test from 'node:test';
import assert from 'node:assert/strict';
import { AI_PROVIDER_FIELDS, TASK_WHERE } from '../public/js/views/ai-provider-fields.js';
import { defaultSettings, settingsSchema } from '../src/core/settings.js';
import { TASK_PICKS } from '../src/ai/provider-registry.js';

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

test('the task choices are the real AIs by name (no "auto"), Gemini first; AgentRouter only for public tasks', () => {
  const tasks = Object.keys(settingsSchema.shape.ai.shape.taskProviders.shape);
  assert.deepEqual(tasks.sort(), ['comments', 'extract', 'ideas', 'imagepost', 'scene', 'script']);
  for (const task of tasks) {
    const f = byPath[`ai.taskProviders.${task}`];
    assert.equal(f[2], 'select');
    const allowed = ['scene', 'comments'].includes(task) ? TASK_PICKS.private : TASK_PICKS.public;
    assert.deepEqual([...values(f)], [...allowed], task);
    assert.equal(values(f).includes('auto'), false, `${task}: no hidden auto`);
    assert.equal(values(f)[0], 'gemini', `${task}: Gemini is the first (default) choice`);
  }
  assert.equal(values(byPath['ai.taskProviders.comments']).includes('agentrouter'), false);
  assert.equal(values(byPath['ai.taskProviders.scene']).includes('agentrouter'), false);
});

test('beside each task, one Hinglish line says where in the app it shows up', () => {
  const where = {
    ideas: /Ideas → Idea inbox/,
    extract: /Ideas → Evidence/,
    script: /Studio/,
    imagepost: /Posts/,
    scene: /Rewrite with AI/,
    comments: /Community/,
  };
  for (const [task, re] of Object.entries(where)) {
    assert.match(TASK_WHERE[task], /^Kahan: /, task);
    assert.match(TASK_WHERE[task], re, task);
    assert.ok(byPath[`ai.taskProviders.${task}`][3].startsWith(TASK_WHERE[task]), `${task}: the line is the field's first help line`);
  }
  assert.ok(Object.isFrozen(TASK_WHERE));
});

test('the Hinglish labels say AgentRouter is a third-party relay and data goes through its server', () => {
  const option = byPath['ai.taskProviders.script'][4].find((o) => o.value === 'agentrouter');
  assert.match(option.label, /third-party relay/);
  assert.match(option.label, /data unke server se hoke jaata hai/);
  assert.match(option.label, /sirf public/);
  assert.match(option.label, /Hindi\/Hinglish/, 'their FAQ: text outside CN/EN/FR/DE/RU may be refused');
  assert.match(byPath['ai.fallbackChain'][3], /data unke server se hoke jaata hai/);
  assert.match(byPath['ai.fallbackModels.openrouter'][1], /:free/);
});

test('the field list is frozen', () => {
  assert.ok(Object.isFrozen(AI_PROVIDER_FIELDS));
});
