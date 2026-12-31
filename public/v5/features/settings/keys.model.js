// App v5 (UI3 Settings slice C1, keys): Settings > Accounts > Keys, the pure side. The app keeps 24 typed keys (and three sign-in tokens that only
// the Connect buttons write). This file decides what the page may show and send:
//   - the 24 slots are a FIXED list, in the app's own order and groups: a name that is not on it sends nothing and is never looked up as a property;
//   - the app's list is read field by field (a whitelist): only "is it saved" and "when" are kept. A key value is never in the answer, and a value
//     that was there by mistake would be dropped here. A slot the answer does not carry, or carries damaged, is "not known", never "saved" or "not set";
//   - a pasted key is checked without ever being repeated, and is never part of any state, request builder or sentence;
//   - the three sign-in tokens are only read (stored or none); no request for them is ever built (the app's own DELETE does not refuse them).
// Pure: no DOM, no network, no timers.
import { keys as K } from '../../strings/en.keys.js';
import { errorKind, isObject, dayText } from './accounts.model.js';

export { errorKind };

const MAX_KEY = 4096;

/** The 24 slots a person may type, in the app's order, each with its group. Kept in step with the app's list by a test (test/v5-settings-keys-model.test.js). */
export const KEY_SLOTS = Object.freeze([
  ['anthropic_api_key', 'ai'], ['openai_api_key', 'ai'], ['gemini_api_key', 'ai'], ['github_models_token', 'ai'], ['openrouter_api_key', 'ai'],
  ['agentrouter_api_key', 'ai'], ['groq_api_key', 'ai'], ['cloudflare_api_token', 'ai'], ['cloudflare_account_id', 'ai'],
  ['elevenlabs_api_key', 'voice'], ['deepgram_api_key', 'captions'],
  ['google_client_id', 'youtube'], ['google_client_secret', 'youtube'],
  ['meta_app_id', 'instagram'], ['meta_app_secret', 'instagram'],
  ['facebook_app_id', 'facebook'], ['facebook_app_secret', 'facebook'],
  ['telegram_bot_token', 'phone'], ['pexels_api_key', 'stock'], ['youtube_api_key', 'research'], ['openai_images_api_key', 'images'],
  ['kaggle_api_token', 'cloud'], ['kaggle_api_token_2', 'cloud'], ['kaggle_api_token_3', 'cloud'],
].map(([name, group]) => Object.freeze({ name, group })));

/** Slots of a service that is closed: a saved key can only be removed (the app refuses a new one). */
export const REMOVE_ONLY = Object.freeze(['github_models_token']);

/** The three sign-in tokens, read only. */
export const SIGN_INS = Object.freeze(['youtube_tokens', 'instagram_tokens', 'facebook_tokens']);

export const KEY_GROUPS = Object.freeze([...new Set(KEY_SLOTS.map((s) => s.group))]);

const SLOTS = new Map(KEY_SLOTS.map((s) => [s.name, s.name]));
const SIGN_IN_SET = new Set(SIGN_INS);

/** The slot name when it is on the list, else null (an odd name, a prototype word, a non-string all give null). */
export const slotOf = (name) => (typeof name === 'string' ? SLOTS.get(name) ?? null : null);

/** The slots of one group, in order. */
export const slotsOfGroup = (group) => KEY_SLOTS.filter((s) => s.group === group);

const STATES = new Set(['saved', 'missing', 'unreadable']);

function stateOf(row) {
  if (!isObject(row)) return 'unknown';
  if (row.scheme === 'unreadable') return 'unreadable';
  if (row.configured === true) return 'saved';
  return row.configured === false ? 'missing' : 'unknown';
}

/**
 * GET /api/secrets -> { slots: { [name]: { state, day } }, signIns: { [name]: 'stored' | 'none' | 'unknown' } } or null when the answer is not a list.
 * `state` is saved | missing | unreadable | unknown; `day` is "8 Nov" for a saved key (else ''). Nothing else of the answer is kept.
 */
export function readKeys(answer, { timeZone } = {}) {
  if (!Array.isArray(answer)) return null;
  const rows = new Map();
  for (const row of answer) if (isObject(row) && typeof row.name === 'string' && !rows.has(row.name)) rows.set(row.name, row);
  const slots = Object.fromEntries(KEY_SLOTS.map(({ name }) => {
    const row = rows.get(name);
    const state = stateOf(row);
    return [name, Object.freeze({ state, day: state === 'saved' ? dayText(row.updatedAt, timeZone) : '' })];
  }));
  const signIns = Object.fromEntries(SIGN_INS.map((name) => {
    const state = stateOf(rows.get(name));
    return [name, state === 'saved' ? 'stored' : state === 'missing' ? 'none' : 'unknown'];
  }));
  return Object.freeze({ slots: Object.freeze(slots), signIns: Object.freeze(signIns) });
}

/** The state word of a slot as the page shows it ('unknown' for a name that is not on the list). */
export const slotState = (keys, name) => {
  const slot = slotOf(name);
  const found = keys && slot ? keys.slots[slot] : null;
  return found && STATES.has(found.state) ? found.state : 'unknown';
};

const req = (method, path) => Object.freeze({ method, path });

/** The request of an action on a slot, or null when the action or the name is not on the lists: nothing odd is ever sent. */
export function keyRequest(action, name) {
  const slot = slotOf(name);
  if (!slot || SIGN_IN_SET.has(slot)) return null;
  if (action === 'save') return REMOVE_ONLY.includes(slot) ? null : req('PUT', `/api/secrets/${slot}`);
  if (action === 'remove') return req('DELETE', `/api/secrets/${slot}`);
  return null;
}

/** The body of a save: the pasted key under `value`. Used once, never kept. */
export const keyBodyOf = (value) => ({ value });

/** { ok: true, value } with the pasted text trimmed, or { ok: false, kind } (a key of K.errors): the reason never repeats the text. */
export function keyCheck(text) {
  const value = typeof text === 'string' ? text.trim() : '';
  if (!value) return { ok: false, kind: 'keyEmpty' };
  if (/[\r\n]/.test(value)) return { ok: false, kind: 'keyOneLine' };
  if (value.length > MAX_KEY) return { ok: false, kind: 'keyTooLong' };
  return { ok: true, value };
}

/** The words of a slot (its name and hint in plain English), or null for a name that is not on the list. The app's own labels are never used. */
export const wordsOf = (name) => (slotOf(name) ? K.names[slotOf(name)] : null);
