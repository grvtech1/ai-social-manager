// Settings → AI for the free legs: fallback order, per-task provider and the leg models (src/core/settings.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { defaultSettings, updateSettings } from '../src/core/settings.js';

test('defaults: Gemini first, then OpenRouter; every task on auto; free OpenRouter model', () => {
  const ai = defaultSettings().ai;
  assert.deepEqual(ai.fallbackChain, ['gemini', 'openrouter']);
  assert.deepEqual(ai.taskProviders, { ideas: 'auto', extract: 'auto', script: 'auto', imagepost: 'auto', scene: 'auto', comments: 'auto' });
  assert.equal(ai.fallbackModels.openrouter, 'nvidia/nemotron-3-ultra-550b-a55b:free');
  assert.equal(ai.fallbackModels.agentrouter, 'gpt-6.1-sol');
  assert.equal(ai.provider, 'template', 'the main AI default is unchanged');
});

test('the fallback order can be changed and AgentRouter added to it', () => {
  const db = freshDb();
  const s = settingsFor(db, { ai: { fallbackChain: ['openrouter', 'gemini', 'agentrouter'] } });
  assert.deepEqual(s.ai.fallbackChain, ['openrouter', 'gemini', 'agentrouter']);
});

test('the fallback order refuses unknown ids, repeats and an empty list', () => {
  const db = freshDb();
  for (const chain of [['gemini', 'nvidia_nim'], ['gemini', 'gemini'], [], ['gemini', 'openrouter', 'agentrouter', 'github_models', 'gemini']]) {
    assert.throws(() => updateSettings(db, { ai: { fallbackChain: chain } }), (err) => err.code === 'invalid_input' || err.status === 422, JSON.stringify(chain));
  }
});

test('a public task may pick AgentRouter; a private task may not', () => {
  const db = freshDb();
  const s = settingsFor(db, { ai: { taskProviders: { script: 'agentrouter', ideas: 'openrouter', extract: 'agentrouter', imagepost: 'gemini' } } });
  assert.equal(s.ai.taskProviders.script, 'agentrouter');
  assert.equal(s.ai.taskProviders.ideas, 'openrouter');
  for (const task of ['comments', 'scene']) {
    assert.throws(() => updateSettings(db, { ai: { taskProviders: { [task]: 'agentrouter' } } }), (err) => err.status === 422, task);
  }
  assert.equal(settingsFor(db, { ai: { taskProviders: { comments: 'openrouter' } } }).ai.taskProviders.comments, 'openrouter');
});

test('a paid OpenRouter model id is refused when saved', () => {
  const db = freshDb();
  assert.throws(() => updateSettings(db, { ai: { fallbackModels: { openrouter: 'openai/gpt-4o' } } }), (err) => {
    assert.equal(err.status, 422);
    assert.match(JSON.stringify(err.details), /:free/);
    return true;
  });
  assert.equal(settingsFor(db, { ai: { fallbackModels: { openrouter: 'google/gemma-4-31b-it:free' } } }).ai.fallbackModels.openrouter, 'google/gemma-4-31b-it:free');
});

test('an AgentRouter model name must be a plain id', () => {
  const db = freshDb();
  assert.throws(() => updateSettings(db, { ai: { fallbackModels: { agentrouter: 'gpt 6 ../x' } } }), (err) => err.status === 422);
  assert.equal(settingsFor(db, { ai: { fallbackModels: { agentrouter: 'gpt-5.6-sol' } } }).ai.fallbackModels.agentrouter, 'gpt-5.6-sol');
});
