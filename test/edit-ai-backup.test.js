// AI Edit on the free key: the free Gemini model saved in Setup → AI is asked first, then the registry backup. Argon is
// not picked on its own (25 Nov: his key's free limit for it is 0, so it only wasted the first request). No network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { freshDb, settingsFor } from './helpers.js';
import { editAiSettings } from '../src/ai/edit-ai.js';
import { structuredCall } from '../src/ai/llm.js';
import { resetAllCircuits } from '../src/ai/circuit-breaker.js';
import { clearModelCache } from '../src/ai/models.js';
import { busy, json, ok, fakeSecrets } from './ai-leg-helpers.js';

const schema = z.object({ title: z.string() });
const secrets = fakeSecrets(['gemini_api_key']);
// what a free Gemini key answers for a model whose free quota is used up (or is zero): a per-model limit, not an empty account
const limited = () => json(429, { error: { code: 429, message: 'Resource has been exhausted (e.g. check quota).', status: 'RESOURCE_EXHAUSTED' } });
const saved = (db, gemini) => settingsFor(db, { ai: { cacheResponses: false, fallbackModels: gemini ? { gemini } : {} } });

// his key's live model list as Google answers it, with Argon on it
const modelList = () => json(200, { models: ['gemini-4-argon', 'gemini-4-hydrogen', 'gemini-3.8-flash'].map((id) => ({ name: `models/${id}`, supportedGenerationMethods: ['generateContent'] })) });

/** Answers by the model asked for; keeps the order of the models sent. A request with no body is the model list. */
function byModel(t, answers) {
  const asked = [];
  t.mock.method(globalThis, 'fetch', async (url, opts = {}) => {
    if (!opts.body) return modelList();
    const { model } = JSON.parse(opts.body);
    asked.push(model);
    return (answers[model] ?? busy)();
  });
  return asked;
}
const call = (db, settings) => structuredCall({ db, secrets, settings, task: 'edit_propose', system: 'sys', user: 'usr', schema, schemaName: 'edit-backup.test.v1', privacyClass: 'private' });

test.beforeEach(() => { resetAllCircuits(); clearModelCache(); });

test('the saved free model answers the first request, and nothing else is asked', async (t) => {
  const db = freshDb();
  const asked = byModel(t, { 'gemini-4-hydrogen': ok('gemini-4-hydrogen') });
  const { settings, model } = await editAiSettings({ settings: saved(db, 'gemini-4-hydrogen'), secrets });
  const res = await call(db, settings);
  assert.equal(model, 'gemini-4-hydrogen');
  assert.equal(res.model, 'gemini-4-hydrogen');
  assert.deepEqual(asked, ['gemini-4-hydrogen']);
});

test('the saved model limited or busy: the registry backup is next, Argon is never asked', async (t) => {
  const db = freshDb();
  const asked = byModel(t, { 'gemini-4-hydrogen': limited });
  const { settings } = await editAiSettings({ settings: saved(db, 'gemini-4-hydrogen'), secrets });
  await assert.rejects(call(db, settings));
  assert.deepEqual(asked, ['gemini-4-hydrogen', 'gemini-3.8-flash']);
});

test('no saved model: the registry default, then the registry backup', async (t) => {
  const db = freshDb();
  const base = saved(db, 'gemini-4-hydrogen');
  const asked = byModel(t, {});
  const { settings, model } = await editAiSettings({ settings: { ...base, ai: { ...base.ai, fallbackModels: {} } }, secrets });
  await assert.rejects(call(db, settings));
  assert.equal(model, null);
  assert.deepEqual(asked, ['gemini-4-hydrogen', 'gemini-3.8-flash']);
});

test('the saved model equal to the registry backup is asked once', async (t) => {
  const db = freshDb();
  const asked = byModel(t, {});
  const { settings } = await editAiSettings({ settings: saved(db, 'gemini-3.8-flash'), secrets });
  await assert.rejects(call(db, settings));
  assert.deepEqual(asked, ['gemini-3.8-flash']);
});

test('an Argon model he saves in Setup → AI himself is still used', async (t) => {
  const db = freshDb();
  const asked = byModel(t, { 'gemini-4-argon': ok('gemini-4-argon') });
  const { settings } = await editAiSettings({ settings: saved(db, 'gemini-4-argon'), secrets });
  await call(db, settings);
  assert.deepEqual(asked, ['gemini-4-argon']);
});
