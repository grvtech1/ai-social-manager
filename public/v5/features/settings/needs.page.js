// App v5 Settings: a choice that cannot work because a key or a token is missing says so where it stands, with the way to the field for it.
// Reads the list of saved keys (names and "saved or not", never a value) when such a section opens. Reads only; not known = nothing is said.
import { html } from '../../core/html.js';
import { settings as W } from '../../strings/en.settings.js';
import { readSecrets } from './keys.api.js';
import { readKeys, slotState } from './keys.model.js';
import { valueNow } from './settings.model.js';

const VOICE_KEYS = new Map([['openai', 'openai_api_key'], ['elevenlabs', 'elevenlabs_api_key'], ['indicf5', 'kaggle_api_token'], ['voxcpm2', 'kaggle_api_token']]);
const KAGGLE = Object.freeze(['kaggle_api_token', 'kaggle_api_token_2', 'kaggle_api_token_3']);
const SECTIONS = Object.freeze(['voice', 'system']);

/** Which key a place waits for ({ slot, text }), or null: nothing is needed, it is saved, or the app did not say. */
export function needOf(place, { keys, voice }) {
  const slot = place === 'kaggle' ? KAGGLE[0] : VOICE_KEYS.get(voice);
  if (!slot || !keys) return null;
  const any = slot === KAGGLE[0] ? KAGGLE : [slot]; // any of his Kaggle accounts is enough
  if (!any.every((name) => slotState(keys, name) === 'missing')) return null;
  return Object.freeze({ slot, text: slot === KAGGLE[0] ? W.needs.kaggle : W.needs.voice });
}

const needView = ({ slot, text }) => html`<p class="set-note" data-tone="warn">${text} <button type="button" class="tlink" data-find="part:keys:${slot}">${W.needs.add}</button></p>`;

export function mountNeeds({ view, request, isAlive, store, phone }) {
  let keys = null;
  const redraw = () => {
    for (const slot of view.querySelectorAll('[data-need]')) {
      const need = needOf(slot.dataset.need, { keys, voice: valueNow(store, 'production.voice.provider') });
      slot.innerHTML = need ? String(needView(need)) : '';
      slot.hidden = !need;
    }
  };
  return {
    redraw,
    async show(group) {
      if (phone() || !SECTIONS.includes(group)) return;
      try { keys = readKeys(await readSecrets(request)); } catch { keys = null; }
      if (isAlive()) redraw();
    },
  };
}
