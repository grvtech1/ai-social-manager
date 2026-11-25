// AI Edit on the free key: Argon is asked first, and when it fails the free Gemini model saved in Setup → AI is asked next
// (before the registry backup). Without this, picking Argon silently dropped the saved model from the chain. No network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { freshDb, settingsFor } from './helpers.js';
import { editAiSettings } from '../src/ai/edit-ai.js';
import { structuredCall } from '../src/ai/llm.js';
import { resetAllCircuits } from '../src/ai/circuit-breaker.js';
import { busy, json, ok, fakeSecrets } from './ai-leg-helpers.js';

const schema = z.object({ title: z.string() });
const secrets = fakeSecrets(['gemini_api_key']);
// what a free Gemini key answers for a model whose free quota is used up (or is zero): a per-model limit, not an empty account
const limited = () => json(429, { error: { code: 429, message: 'Resource has been exhausted (e.g. check quota).', status: 'RESOURCE_EXHAUSTED' } });
const listed = async () => ({ source: 'live', models: [{ id: 'gemini-4-argon' }, { id: 'gemini-4-hydrogen' }, { id: 'gemini-3.8-flash' }] });
const saved = (db, gemini) => settingsFor(db, { ai: { cacheResponses: false, fallbackModels: gemini ? { gemini } : {} } });

/** Answers by the model asked for; keeps the order of the models sent. */
function byModel(t, answers) {
  const asked = [];
  t.mock.method(globalThis, 'fetch', async (url, opts = {}) => {
    const { model } = JSON.parse(opts.body);
    asked.push(model);
    return (answers[model] ?? busy)();
  });
  return asked;
}
const call = (db, settings) => structuredCall({ db, secrets, settings, task: 'edit_propose', system: 'sys', user: 'usr', schema, schemaName: 'edit-backup.test.v1', privacyClass: 'private' });

test.beforeEach(() => resetAllCircuits());

test('Argon picked: the saved free model is named as the next model; his settings are not changed', async () => {
  const db = freshDb();
  const settings = saved(db, 'gemini-4-hydrogen');
  const r = await editAiSettings({ settings, secrets, listModels: listed });
  assert.equal(r.model, 'gemini-4-argon');
  assert.deepEqual(r.settings.ai.fallbackBackups, { gemini: ['gemini-4-hydrogen'] });
  assert.equal(settings.ai.fallbackBackups, undefined);
  assert.equal(settings.ai.fallbackModels.gemini, 'gemini-4-hydrogen');
});

test('no Argon, no saved model, or the saved model is Argon: no extra model', async () => {
  const db = freshDb();
  const none = async () => ({ source: 'live', models: [{ id: 'gemini-4-hydrogen' }] });
  const a = await editAiSettings({ settings: saved(db, 'gemini-4-hydrogen'), secrets, listModels: none });
  assert.equal(a.settings.ai.fallbackBackups, undefined);
  const base = saved(db, 'gemini-4-hydrogen');
  const empty = { ...base, ai: { ...base.ai, fallbackModels: {} } };
  const b = await editAiSettings({ settings: empty, secrets, listModels: listed });
  assert.equal(b.settings.ai.fallbackBackups, undefined);
  const c = await editAiSettings({ settings: saved(db, 'gemini-4-argon'), secrets, listModels: listed });
  assert.equal(c.settings.ai.fallbackBackups, undefined);
});

test('Argon out of quota: the saved model answers', async (t) => {
  const db = freshDb();
  const { settings } = await editAiSettings({ settings: saved(db, 'gemini-4-hydrogen'), secrets, listModels: listed });
  const asked = byModel(t, { 'gemini-4-argon': limited, 'gemini-4-hydrogen': ok('gemini-4-hydrogen') });
  const res = await call(db, settings);
  assert.equal(res.model, 'gemini-4-hydrogen');
  assert.deepEqual(asked, ['gemini-4-argon', 'gemini-4-hydrogen']);
});

test('all fail: Argon, then the saved model, then the registry backup, each once', async (t) => {
  const db = freshDb();
  const { settings } = await editAiSettings({ settings: saved(db, 'gemini-4-hydrogen'), secrets, listModels: listed });
  const asked = byModel(t, { 'gemini-4-argon': limited });
  await assert.rejects(call(db, settings));
  assert.deepEqual(asked, ['gemini-4-argon', 'gemini-4-hydrogen', 'gemini-3.8-flash']);
});

test('the saved model equal to the registry backup is asked once', async (t) => {
  const db = freshDb();
  const { settings } = await editAiSettings({ settings: saved(db, 'gemini-3.8-flash'), secrets, listModels: listed });
  const asked = byModel(t, { 'gemini-4-argon': limited });
  await assert.rejects(call(db, settings));
  assert.deepEqual(asked, ['gemini-4-argon', 'gemini-3.8-flash']);
});
