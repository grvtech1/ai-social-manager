// The AI Edit tasks' AI: the free Gemini model saved in Setup → AI, Gemini only (₹0); no AI at all on a billed Gemini key
// or without a key (the rules decide); the main AI only when he chooses it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { editAiSettings } from '../src/ai/edit-ai.js';

const SETTINGS = { ai: { provider: 'openai_compatible', freeFallbacks: true, gemini: { freeTier: true }, fallbackModels: { gemini: 'gemini-4-hydrogen' } }, aiEdit: { ai: 'free' } };
const keyed = { has: (n) => n === 'gemini_api_key' };

test('free mode: the saved free model, Gemini only, never the paid main AI', async () => {
  const r = await editAiSettings({ settings: SETTINGS, secrets: keyed });
  assert.deepEqual([r.model, r.source, r.settings.ai.provider, r.settings.ai.fallbackModels.gemini], ['gemini-4-hydrogen', 'free Gemini', 'template', 'gemini-4-hydrogen']);
  assert.deepEqual(r.settings.ai.fallbackOnly, ['gemini'], 'not the other free fallbacks');
  assert.equal(r.none, undefined);
  assert.equal(SETTINGS.ai.provider, 'openai_compatible', 'his settings are not changed');
});

test('₹0: no Gemini key, or a Gemini key with billing on, means no AI call at all (the rules decide)', async () => {
  const noKey = await editAiSettings({ settings: SETTINGS, secrets: { has: () => false } });
  assert.deepEqual([noKey.none, noKey.settings.ai.provider, noKey.settings.ai.freeFallbacks], [true, 'template', false]);
  const billed = await editAiSettings({ settings: { ...SETTINGS, ai: { ...SETTINGS.ai, gemini: { freeTier: false } } }, secrets: keyed });
  assert.equal(billed.none, true);
  assert.match(billed.source, /billing on/);
});

test('main mode: the main AI of Setup → AI, as he chose', async () => {
  const r = await editAiSettings({ settings: { ...SETTINGS, aiEdit: { ai: 'main' } }, secrets: keyed });
  assert.equal(r.settings.ai.provider, 'openai_compatible');
  assert.equal(r.source, 'main AI');
});

test('local edit mode overrides the main cloud AI without requesting keys', async () => {
  const settings = { ...SETTINGS, ai: { ...SETTINGS.ai, local: { model: 'local-small:2b' } }, aiEdit: { ai: 'local' } };
  const r = await editAiSettings({ settings, secrets: { has() { throw new Error('no keys'); } } });
  assert.equal(r.settings.ai.provider, 'local');
  assert.equal(r.settings.ai.freeFallbacks, false);
  assert.equal(r.model, 'local-small:2b');
  assert.equal(settings.ai.provider, 'openai_compatible');
});
