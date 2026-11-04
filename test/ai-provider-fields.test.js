// Settings → AI fields for the free legs (public/js/views/ai-provider-fields.js): pure data, no DOM.
import test from 'node:test';
import assert from 'node:assert/strict';
import { AGENTROUTER_OFF, AI_PROVIDER_FIELDS, TASK_WHERE } from '../public/js/views/ai-provider-fields.js';
import { defaultSettings, settingsSchema } from '../src/core/settings.js';
import { TASK_PICKS, providerById } from '../src/ai/provider-registry.js';

const get = (obj, path) => path.split('.').reduce((o, k) => o?.[k], obj);
const byPath = Object.fromEntries(AI_PROVIDER_FIELDS.map((f) => [f[0], f]));
const values = (f) => f[4].map((o) => o.value);

test('every field points at a real setting', () => {
  const defaults = defaultSettings();
  for (const [path] of AI_PROVIDER_FIELDS) assert.notEqual(get(defaults, path), undefined, path);
});

test('the fallback order, the OpenRouter model and every task are in Settings → AI; no AgentRouter model field', () => {
  for (const path of ['ai.freeFallbacks', 'ai.fallbackChain', 'ai.fallbackModels.openrouter',
    'ai.taskProviders.ideas', 'ai.taskProviders.extract', 'ai.taskProviders.script', 'ai.taskProviders.imagepost', 'ai.taskProviders.scene', 'ai.taskProviders.comments']) {
    assert.ok(byPath[path], `missing field ${path}`);
  }
  assert.equal(byPath['ai.fallbackChain'][2], 'lines');
  assert.equal(byPath['ai.fallbackModels.agentrouter'], undefined, 'AgentRouter is off for the app');
});

test('the task choices are the real AIs by name (no "auto"): Gemini first, then OpenRouter; never AgentRouter', () => {
  const tasks = Object.keys(settingsSchema.shape.ai.shape.taskProviders.shape);
  assert.deepEqual(tasks.sort(), ['comments', 'extract', 'ideas', 'imagepost', 'scene', 'script']);
  for (const task of tasks) {
    const f = byPath[`ai.taskProviders.${task}`];
    assert.equal(f[2], 'select');
    const allowed = ['scene', 'comments'].includes(task) ? TASK_PICKS.private : TASK_PICKS.public;
    assert.deepEqual([...values(f)], [...allowed], task);
    // Public tasks may also pick the two public-only legs (groq-cf leg); the private ones keep Gemini and OpenRouter.
    assert.deepEqual([...values(f)], ['scene', 'comments'].includes(task) ? ['gemini', 'openrouter'] : ['gemini', 'openrouter', 'groq', 'cloudflare'], task);
    assert.match(f[4][0].label, /default/);
  }
});

test('beside each task, one English line says where in the app it shows up', () => {
  const where = { ideas: /Ideas → Idea inbox/, extract: /Ideas → Evidence/, script: /Studio/, imagepost: /Posts/, scene: /Rewrite with AI/, comments: /Community/ };
  for (const [task, re] of Object.entries(where)) {
    assert.match(TASK_WHERE[task], /^Where: /, task);
    assert.match(TASK_WHERE[task], re, task);
    assert.ok(byPath[`ai.taskProviders.${task}`][3].startsWith(TASK_WHERE[task]), `${task}: the line is the field's first help line`);
  }
  assert.ok(Object.isFrozen(TASK_WHERE));
});

test('the help says a busy pick falls back and the job says who wrote it', () => {
  assert.match(byPath['ai.taskProviders.script'][3], /busy/);
  assert.match(byPath['ai.taskProviders.script'][3], /who produced it/);
});

test('AgentRouter is shown only as a muted "band" line, in English', () => {
  assert.equal(AGENTROUTER_OFF, 'AgentRouter: for coding tools only (Claude Code / Codex) — their Terms of Use forbid content work, so it is disabled in this app');
  assert.equal(providerById('agentrouter').offReason, AGENTROUTER_OFF);
  assert.match(byPath['ai.fallbackModels.openrouter'][1], /:free/);
});

test('the field list is frozen', () => {
  assert.ok(Object.isFrozen(AI_PROVIDER_FIELDS));
});
