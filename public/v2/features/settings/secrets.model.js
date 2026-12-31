// R4-V2 P7-S1: keys and secrets, pure. The rule of this file: a secret VALUE never comes back, never reaches the screen and is never
// part of any text, error or log line. The list the server sends is copied field by field (a whitelist), so a value that should not be
// there is dropped here even if a server bug sent it. Only "is it set" and "when" are kept.
import { STRINGS } from '../../strings/en.js';

const T = STRINGS.settingsA;
const MAX_SECRET_LENGTH = 4096;
const FIRST_GROUP = 'AI';

/** The key slot of each main AI the chooser offers (src/core/secrets.js names). */
export const PROVIDER_KEYS = Object.freeze({ openai: 'openai_api_key', gemini: 'gemini_api_key', anthropic: 'anthropic_api_key' });

const isRow = (x) => x && typeof x === 'object' && typeof x.name === 'string' && typeof x.label === 'string';

/**
 * GET /api/secrets -> { groups: [{ group, rows: [{ name, label, hint, set, updated }] }], connected: [{ label, set }] }.
 * `connected` = the sign-in tokens of YouTube, Instagram and Facebook: shown as "stored" or "none", never edited here.
 */
export function secretRows(list) {
  const rows = Array.isArray(list) ? list.filter(isRow) : [];
  const byGroup = new Map();
  for (const x of rows.filter((r) => !r.internal)) {
    const group = String(x.group || T.secrets.otherGroup);
    const known = T.secrets.names[x.name]; // a name and hint in simple English; the server's own words are only the fallback
    const row = Object.freeze({ name: x.name, label: known?.label ?? x.label, hint: known ? (known.hint ?? '') : (x.hint ? String(x.hint) : ''), set: Boolean(x.configured), updated: x.updatedAt ? String(x.updatedAt) : '', ...(x.removeOnly === true ? { removeOnly: true } : {}) });
    byGroup.set(group, [...(byGroup.get(group) ?? []), row]);
  }
  const names = [...byGroup.keys()];
  const ordered = [...names.filter((g) => g === FIRST_GROUP), ...names.filter((g) => g !== FIRST_GROUP)];
  return Object.freeze({
    groups: ordered.map((group) => Object.freeze({ group: T.secrets.groups[group] ?? group, rows: Object.freeze(byGroup.get(group)) })),
    connected: rows.filter((r) => r.internal).map((r) => Object.freeze({ label: T.secrets.signIns[r.name] ?? r.label, set: Boolean(r.configured) })),
  });
}

/**
 * What may be sent. { ok: true, value } with the pasted text trimmed, or { ok: false, reason } with a sentence that never repeats the text.
 */
export function secretCheck(text) {
  const value = String(text ?? '').trim();
  if (!value) return { ok: false, reason: T.secrets.errors.empty };
  if (/[\r\n]/.test(value)) return { ok: false, reason: T.secrets.errors.oneLine };
  if (value.length > MAX_SECRET_LENGTH) return { ok: false, reason: T.secrets.errors.tooLong };
  return { ok: true, value };
}
