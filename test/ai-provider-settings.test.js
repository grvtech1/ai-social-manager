// Settings → AI for the free legs: fallback order, per-task provider and the leg models (src/core/settings.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { defaultSettings, getSettings, updateSettings } from '../src/core/settings.js';
import { nowIso } from '../src/core/util.js';

const GEMINI_EVERYWHERE = { ideas: 'gemini', extract: 'gemini', script: 'gemini', imagepost: 'gemini', scene: 'gemini', comments: 'gemini' };

test('defaults: Gemini first, then OpenRouter; every task picks Gemini by name (no hidden auto); free OpenRouter model', () => {
  const ai = defaultSettings().ai;
  assert.deepEqual(ai.fallbackChain, ['gemini', 'openrouter']);
  assert.deepEqual(ai.taskProviders, GEMINI_EVERYWHERE);
  assert.equal(ai.fallbackModels.openrouter, 'nvidia/nemotron-3-ultra-550b-a55b:free');
  assert.equal(ai.fallbackModels.agentrouter, 'gpt-6.1-sol');
  assert.equal(ai.provider, 'template', 'the main AI default is unchanged');
});

test('the fallback order can be changed; "agentrouter" in it is dropped (off for the app: its terms forbid content work)', () => {
  const db = freshDb();
  assert.deepEqual(settingsFor(db, { ai: { fallbackChain: ['openrouter', 'gemini'] } }).ai.fallbackChain, ['openrouter', 'gemini']);
  assert.deepEqual(settingsFor(db, { ai: { fallbackChain: ['openrouter', 'agentrouter', 'gemini'] } }).ai.fallbackChain, ['openrouter', 'gemini']);
});

test('a stored order of only AgentRouter reads as the default order', () => {
  const db = freshDb();
  db.run("INSERT INTO settings (key, value_json, updated_at) VALUES ('app', ?, ?)", JSON.stringify({ ai: { fallbackChain: ['agentrouter'] } }), nowIso());
  assert.deepEqual(getSettings(db).ai.fallbackChain, ['gemini', 'openrouter']);
});

test('the fallback order refuses unknown ids, repeats and an empty list', () => {
  const db = freshDb();
  for (const chain of [['gemini', 'nvidia_nim'], ['gemini', 'gemini'], [], ['gemini', 'openrouter', 'agentrouter', 'github_models', 'gemini']]) {
    assert.throws(() => updateSettings(db, { ai: { fallbackChain: chain } }), (err) => err.code === 'invalid_input' || err.status === 422, JSON.stringify(chain));
  }
});

test('old settings: a stored "agentrouter" pick reads as Gemini (public and private tasks), and is dropped from the order', () => {
  const db = freshDb();
  const stored = { ai: { fallbackChain: ['agentrouter', 'gemini', 'openrouter'], taskProviders: { script: 'agentrouter', ideas: 'agentrouter', extract: 'openrouter', imagepost: 'agentrouter' } } };
  db.run("INSERT INTO settings (key, value_json, updated_at) VALUES ('app', ?, ?)", JSON.stringify(stored), nowIso());
  const s = getSettings(db);
  assert.deepEqual(s.ai.taskProviders, { ...GEMINI_EVERYWHERE, extract: 'openrouter' });
  assert.deepEqual(s.ai.fallbackChain, ['gemini', 'openrouter']);
});

test('OpenRouter can be picked for any task, private ones too', () => {
  const db = freshDb();
  const s = settingsFor(db, { ai: { taskProviders: { script: 'openrouter', comments: 'openrouter', scene: 'openrouter' } } });
  assert.equal(s.ai.taskProviders.script, 'openrouter');
  assert.equal(s.ai.taskProviders.comments, 'openrouter');
  assert.equal(s.ai.taskProviders.scene, 'openrouter');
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

test('a stored "auto" (saved before 26 Oct) is read as Gemini, and the other stored picks stay as they were', () => {
  const db = freshDb();
  const stored = { ai: { taskProviders: { ideas: 'auto', extract: 'auto', script: 'openrouter', imagepost: 'auto', scene: 'auto', comments: 'auto' } } };
  db.run("INSERT INTO settings (key, value_json, updated_at) VALUES ('app', ?, ?)", JSON.stringify(stored), nowIso());
  const s = getSettings(db);
  assert.deepEqual(s.ai.taskProviders, { ...GEMINI_EVERYWHERE, script: 'openrouter' });
  // A save after that writes the explicit name, never "auto" again.
  const next = updateSettings(db, { ai: { taskProviders: { ideas: 'openrouter' } } });
  assert.equal(next.ai.taskProviders.extract, 'gemini');
  assert.equal(JSON.parse(db.get("SELECT value_json FROM settings WHERE key = 'app'").value_json).ai.taskProviders.extract, 'gemini');
});

test('"auto" sent by an old page is still accepted (read as Gemini); an unknown pick is refused', () => {
  const db = freshDb();
  assert.equal(settingsFor(db, { ai: { taskProviders: { comments: 'auto' } } }).ai.taskProviders.comments, 'gemini');
  assert.throws(() => updateSettings(db, { ai: { taskProviders: { script: 'main' } } }), (err) => err.status === 422);
});
