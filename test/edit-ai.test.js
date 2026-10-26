// The AI Edit tasks' AI: Gemini Argon on the free key, but only when his key's live list shows it;
// else the free Gemini model; Gemini only (₹0); no AI at all on a billed Gemini key or without a
// key (the rules decide); the main AI only when he chooses it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { editAiSettings, pickArgon } from '../src/ai/edit-ai.js';

const SETTINGS = { ai: { provider: 'openai_compatible', freeFallbacks: true, gemini: { freeTier: true }, fallbackModels: { gemini: 'gemini-3.8-flash' } }, aiEdit: { ai: 'free' } };
const keyed = { has: (n) => n === 'gemini_api_key' };

test('pickArgon: an Argon id from the list (stable before preview), else none', () => {
  assert.equal(pickArgon([{ id: 'gemini-4-argon-preview-10-2026' }, { id: 'gemini-4-argon' }, { id: 'gemini-3.8-flash' }]), 'gemini-4-argon');
  assert.equal(pickArgon(['gemini-4-argon-preview']), 'gemini-4-argon-preview');
  assert.equal(pickArgon([{ id: 'gemini-3.8-flash' }]), null);
  assert.equal(pickArgon(null), null);
});

test('free mode: Argon when his key lists it, Gemini only, never the paid main AI', async () => {
  const listed = async () => ({ source: 'live', models: [{ id: 'gemini-4-argon' }, { id: 'gemini-3.8-flash' }] });
  const r = await editAiSettings({ settings: SETTINGS, secrets: keyed, listModels: listed });
  assert.deepEqual([r.model, r.argon, r.settings.ai.provider, r.settings.ai.fallbackModels.gemini], ['gemini-4-argon', true, 'template', 'gemini-4-argon']);
  assert.deepEqual(r.settings.ai.fallbackOnly, ['gemini'], 'not the other free fallbacks');
  assert.equal(r.none, undefined);
  assert.equal(SETTINGS.ai.provider, 'openai_compatible', 'his settings are not changed');
});

test('no Argon in the list, a built-in list, or no network: the configured free Gemini model', async () => {
  for (const listModels of [async () => ({ source: 'live', models: [{ id: 'gemini-3.8-flash' }] }), async () => ({ source: 'built-in', models: [{ id: 'gemini-4-argon' }] }), async () => { throw new Error('offline'); }]) {
    const r = await editAiSettings({ settings: SETTINGS, secrets: keyed, listModels });
    assert.deepEqual([r.model, r.argon, r.settings.ai.provider], ['gemini-3.8-flash', false, 'template']);
  }
});

test('₹0: no Gemini key, or a Gemini key with billing on, means no AI call at all (the rules decide)', async () => {
  const notAsked = async () => { throw new Error('must not ask'); };
  const noKey = await editAiSettings({ settings: SETTINGS, secrets: { has: () => false }, listModels: notAsked });
  assert.deepEqual([noKey.none, noKey.settings.ai.provider, noKey.settings.ai.freeFallbacks], [true, 'template', false]);
  const billed = await editAiSettings({ settings: { ...SETTINGS, ai: { ...SETTINGS.ai, gemini: { freeTier: false } } }, secrets: keyed, listModels: notAsked });
  assert.equal(billed.none, true);
  assert.match(billed.source, /billing on/);
});

test('main mode: the main AI of Setup → AI, as he chose', async () => {
  const r = await editAiSettings({ settings: { ...SETTINGS, aiEdit: { ai: 'main' } }, secrets: keyed, listModels: async () => { throw new Error('not asked'); } });
  assert.equal(r.settings.ai.provider, 'openai_compatible');
  assert.equal(r.source, 'main AI');
});

test('local edit mode overrides the main cloud AI without requesting keys or a provider list', async () => {
  const settings = { ...SETTINGS, ai: { ...SETTINGS.ai, local: { model: 'local-small:2b' } }, aiEdit: { ai: 'local' } };
  const r = await editAiSettings({ settings, secrets: { has() { throw new Error('no keys'); } }, listModels: async () => { throw new Error('no cloud list'); } });
  assert.equal(r.settings.ai.provider, 'local');
  assert.equal(r.settings.ai.freeFallbacks, false);
  assert.equal(r.model, 'local-small:2b');
  assert.equal(settings.ai.provider, 'openai_compatible');
});
