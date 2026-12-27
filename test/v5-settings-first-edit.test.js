// Settings > Voice and sound, Recordings: "First edit" (aiEdit.firstEdit). It stays at the newest take until he changes it; the sentence about who reads his
// words is about the reader that is really set, by the rule of src/edit/ask-meaning.js (the main AI is never asked, a billed Google key is not used).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { readerOf, mountNeeds } from '../public/v5/features/settings/needs.page.js';
import { createEditStore, defOf, CARDS } from '../public/v5/features/settings/settings.model.js';
import { controlView, fieldWords, optionLabel } from '../public/v5/features/settings/settings.view.js';
import { search } from '../public/v5/features/settings/find.model.js';
import { INDEX } from '../public/v5/features/settings/find.index.js';
import { settings as W } from '../public/v5/strings/en.settings.js';
import { STRINGS as V2 } from '../public/v2/strings/en.js';
import { editAiSettings } from '../src/ai/edit-ai.js';

const PATH = 'aiEdit.firstEdit';
const store = (settings = {}) => createEditStore({ settings: { aiEdit: { firstEdit: 'newest', ai: 'free' }, ai: { gemini: { freeTier: true } }, ...settings }, memory: {} });
const keysWith = (state) => ({ slots: { gemini_api_key: { state } } });

test('it stands with the recordings, first, with two plain choices, and the newest take is the default', () => {
  const card = CARDS.find((c) => c.defs.some((d) => d.path === PATH));
  assert.equal(card.id, 'voice-recordings');
  assert.equal(card.group, 'voice');
  assert.equal(card.defs[0].path, PATH);
  assert.equal(fieldWords(PATH).label, 'First edit');
  assert.deepEqual(['newest', 'all'].map((v) => optionLabel(PATH, v)), ['Only the newest take', 'From all my takes']);
  assert.equal(JSON.parse(fs.readFileSync(new URL('../config/default-settings.json', import.meta.url), 'utf8')).aiEdit.firstEdit, 'newest');
  assert.match(fieldWords(PATH).hint, /asks you where it is not sure/);
  assert.match(V2.settingsB.f[PATH].hint, /free AI as text, never the picture or the sound/, 'the older look says it too');
});

test('the search finds it by the words he would type', () => {
  for (const word of ['first edit', 'takes', 'cut']) assert.ok(JSON.stringify(search(INDEX, word).slice(0, 5)).includes(PATH), word);
});

test('who reads his words is the same answer as the one of the app', async () => {
  for (const ai of ['free', 'main', 'local']) for (const freeTier of [true, false]) for (const saved of [true, false]) {
    const settings = { aiEdit: { ai }, ai: { gemini: { freeTier }, local: {}, fallbackModels: {} } };
    const real = await editAiSettings({ settings, secrets: { has: () => saved } });
    const want = ai === 'main' || real.none ? 'none' : ai === 'local' ? 'here' : 'google';
    assert.equal(readerOf({ keys: keysWith(saved ? 'saved' : 'missing'), ai, freeTier }), want, `${ai} ${freeTier} ${saved}`);
  }
  assert.equal(readerOf({ keys: null, ai: 'free', freeTier: true }), 'unknown', 'the keys are not read yet');
});

test('the sentence stands under the setting, and for what is saved, not for what is only chosen', async () => {
  assert.match(String(controlView(defOf(PATH), 'newest', {})), /data-reader/);
  assert.doesNotMatch(String(controlView(defOf(PATH), 'newest', { readOnly: true })), /data-reader/);
  const slot = { textContent: '' };
  const view = { querySelectorAll: (q) => (q === '[data-reader]' ? [slot] : []) };
  const s = store();
  const needs = mountNeeds({ view, isAlive: () => true, phone: () => false, store: s, request: async () => ({ secrets: [] }) });
  needs.redraw();
  assert.equal(slot.textContent, W.reader.unknown);
  const local = mountNeeds({ view, isAlive: () => true, phone: () => false, store: store({ aiEdit: { ai: 'local' } }), request: async () => ({}) });
  local.redraw();
  assert.equal(slot.textContent, W.reader.here);
  assert.match(W.reader.google, /never the picture or the sound/);
});
