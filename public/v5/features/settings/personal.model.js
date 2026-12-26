// App v5 (UI3 Settings slice C2, personalization): Settings > Personalization, the pure side. The group holds the voice sample, your own voice clip,
// your presenter photo (each with its consent), the brand memory summary and a few facts about this computer. This file decides what the page may
// show and send:
//   - the cards, the parts a link may bring into view and the scope of each card are FIXED lists: a name that is not on them is never looked up as a property;
//   - an upload is checked here first, with the app's own rules (type, size, the first bytes of the file, the words, the consent box), so a refusal is a
//     plain sentence before anything is sent. No file name ever goes out or comes into a sentence: the app is given a plain name made here;
//   - the app's answers are read field by field (a whitelist): a path, a token or any other field never comes through, and a damaged answer is
//     "not known", never "saved" or "consent given";
//   - a picture or a sound is shown only through the app's own local address (/files/...), never from anywhere else, never as data in the page;
//   - the words of an error come from its code, never from the app's own sentence.
// Pure: no DOM, no network, no timers.
import { fill, isObject, dayText } from './accounts.model.js';

export { fill, isObject };

/** What a change reaches: the three plain labels, in the order a person reads them. */
export const SCOPE_IDS = Object.freeze(['video', 'future', 'app']);

/** The cards of the group, in order, with the one scope each shows (read from what the app stores: a setting for new videos, or a fact about the app). */
export const CARD_SCOPE = Object.freeze([['sample', 'future'], ['ref', 'future'], ['photo', 'future'], ['memory', 'future'], ['machine', 'app'], ['ready', 'app']].map(([id, scope]) => Object.freeze({ id, scope })));
export const CARD_IDS = Object.freeze(CARD_SCOPE.map((c) => c.id));
const CARDS = new Map(CARD_IDS.map((id) => [id, id]));
const SCOPE_OF = new Map(CARD_SCOPE.map((c) => [c.id, c.scope]));

/** The card a link may bring into view (#/settings/personal?field=<card>): a Map lookup, so a prototype word, a path or a long string selects nothing. */
export const partOf = (id) => (typeof id === 'string' ? CARDS.get(id) ?? null : null);
/** The scope of a card (one of SCOPE_IDS), or null for a name that is not a card. */
export const scopeOf = (id) => (typeof id === 'string' ? SCOPE_OF.get(id) ?? null : null);

// ---------- the files ----------
const MIB = 1024 * 1024;
const MIME = new Map([['.wav', 'audio/wav'], ['.mp3', 'audio/mpeg'], ['.png', 'image/png'], ['.jpg', 'image/jpeg'], ['.jpeg', 'image/jpeg']]);
const UPLOADS = new Map([
  ['ref', Object.freeze({ exts: Object.freeze(['.wav', '.mp3']), max: 30 * MIB, big: 'refTooBig', stem: 'voice-reference' })], // the app's own limit: 30 MiB
  ['photo', Object.freeze({ exts: Object.freeze(['.png', '.jpg', '.jpeg']), max: 25_000_000, big: 'photoTooBig', stem: 'presenter-photo' })], // the app's own limit: 25 MB
]);
export const TRANSCRIPT_MAX = 500;
export const HEAD_BYTES = 16;

/** The rules of an upload kind ('ref' or 'photo'), or null. */
export const uploadRule = (kind) => (typeof kind === 'string' ? UPLOADS.get(kind) ?? null : null);

/** The ending of a file name from its last dot, in lower case ('' when there is none). */
export function extOf(name) {
  const text = typeof name === 'string' ? name : '';
  const dot = text.lastIndexOf('.');
  return dot < 0 ? '' : text.slice(dot).toLowerCase();
}

const latin = (b, from, to) => String.fromCharCode(...b.slice(from, to));

/** What a file really is, from its first bytes (the same test the app makes): png, jpeg, wav, mp3, else null. */
export function sniff(head) {
  const b = head instanceof Uint8Array ? head : Array.isArray(head) ? Uint8Array.from(head) : new Uint8Array(0);
  if (b.length >= 4 && b[0] === 0x89 && latin(b, 1, 4) === 'PNG') return 'png';
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpeg';
  if (b.length >= 12 && latin(b, 0, 4) === 'RIFF' && latin(b, 8, 12) === 'WAVE') return 'wav';
  if (b.length >= 3 && (latin(b, 0, 3) === 'ID3' || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0))) return 'mp3';
  return null;
}
const SNIFFED = new Map([['.wav', 'wav'], ['.mp3', 'mp3'], ['.png', 'png'], ['.jpg', 'jpeg'], ['.jpeg', 'jpeg']]);

/**
 * One file before it is sent: { ok: true, ext } or { ok: false, kind } with a key of the error words (errors.<kind>). `file` = { name, size, head }.
 * The name is only used for its ending; it is never kept or repeated.
 */
export function checkFile(kind, file) {
  const rule = uploadRule(kind);
  if (!rule || !isObject(file) || typeof file.name !== 'string' || !file.name) return { ok: false, kind: 'noFile' };
  const ext = extOf(file.name);
  if (!rule.exts.includes(ext)) return { ok: false, kind: 'badType' };
  if (!Number.isFinite(file.size) || file.size <= 0) return { ok: false, kind: 'empty' };
  if (file.size > rule.max) return { ok: false, kind: rule.big };
  if (sniff(file.head) !== SNIFFED.get(ext)) return { ok: false, kind: 'badContent' };
  return { ok: true, ext };
}

/** The words of the clip: { ok: true, text } trimmed, or { ok: false, kind }. */
export function checkWords(text) {
  const value = typeof text === 'string' ? text.trim() : '';
  if (!value) return { ok: false, kind: 'noWords' };
  if (value.length > TRANSCRIPT_MAX) return { ok: false, kind: 'wordsLong' };
  return { ok: true, text: value };
}

// ---------- the requests ----------
const req = (method, path, body) => Object.freeze(body === undefined ? { method, path } : { method, path, body });

/** The one upload request of a clip: the plain name, the consent flag and the words travel in the address; the file is the body. */
export function refUploadRequest(ext, words) {
  const rule = uploadRule('ref');
  if (!rule.exts.includes(ext) || !checkWords(words).ok) return null;
  const q = new URLSearchParams({ filename: `${rule.stem}${ext}`, voice_consent: '1', transcript: words.trim() });
  return Object.freeze({ ...req('POST', `/api/settings/voice-ref?${q}`), headers: Object.freeze({ 'Content-Type': MIME.get(ext) }) });
}
export const refClearRequest = () => req('DELETE', '/api/settings/voice-ref');

/** The upload of a photo as an asset (the first of its two requests), the setting that puts it in use (the second), and the one that takes it out. */
export function photoUploadRequest(ext) {
  const rule = uploadRule('photo');
  if (!rule.exts.includes(ext)) return null;
  const q = new URLSearchParams({ kind: 'presenter_photo', usage_rights: 'owned', voice_consent: '1', filename: `${rule.stem}${ext}` });
  return Object.freeze({ ...req('POST', `/api/assets?${q}`), headers: Object.freeze({ 'Content-Type': MIME.get(ext) }) });
}
const ASSET_ID = /^[A-Za-z0-9_-]{1,64}$/;
export const assetIdOf = (answer) => (isObject(answer) && typeof answer.id === 'string' && ASSET_ID.test(answer.id) ? answer.id : null);
export const photoUseRequest = (id) => (typeof id === 'string' && ASSET_ID.test(id) ? req('PUT', '/api/settings', { presenter: { photoAssetId: id } }) : null);
export const photoClearRequest = () => req('PUT', '/api/settings', { presenter: { photoAssetId: '' } });

export const READ = Object.freeze({
  ref: '/api/settings/voice-ref', settings: '/api/settings', assets: '/api/assets', kokoro: '/api/voices/kokoro', windows: '/api/voices', rig: '/api/presenter/animated/status', ready: '/api/production/tools',
});

// ---------- the sample ----------
const VOICE_ID = /^[A-Za-z0-9_-]{1,40}$/;
export const SPEED_MIN = 0.7;
export const SPEED_MAX = 1.4;

/** The sample request for the voice and speed the page shows now, or a { kind } for the sentence that says why not. `engine` is the voice engine setting. */
export function sampleRequest({ engine, voice, speed }) {
  if (engine !== 'kokoro') return { ok: false, kind: 'notThisVoice' };
  const n = typeof speed === 'number' ? speed : typeof speed === 'string' && speed.trim() !== '' ? Number(speed) : NaN;
  if (!Number.isFinite(n) || n < SPEED_MIN || n > SPEED_MAX) return { ok: false, kind: 'badSpeed' };
  if (typeof voice !== 'string' || !VOICE_ID.test(voice)) return { ok: false, kind: 'noVoice' };
  return { ok: true, request: req('POST', '/api/voices/kokoro/preview', { voice, speed: n }) };
}

const LOCAL_MEDIA = /^\/files(?:\/[\w.~!*'()%-]+)+$/;
/** An address inside the app's own media folder (/files/...) with no dot-dot, no slash or backslash hidden in an escape, else null. */
export function localMediaUrl(value) {
  if (typeof value !== 'string' || value.length > 600 || !LOCAL_MEDIA.test(value)) return null;
  const parts = value.split('/').slice(1);
  try {
    if (parts.some((p) => { const d = decodeURIComponent(p); return d === '.' || d === '..' || /[\\/\u0000-\u001f]/.test(d); })) return null;
  } catch {
    return null;
  }
  return value;
}

// ---------- what the app says ----------
const day = (iso, timeZone) => dayText(iso, timeZone);
const consentOf = (flag) => (flag === 1 || flag === true ? 'given' : flag === 0 || flag === false ? 'none' : 'unknown');
const clip = (text, max) => (typeof text === 'string' ? text.trim().slice(0, max) : '');

/** The asset rows of GET /api/assets, field by field: { id, kind, url, consent }. A row without a text id is dropped; no path or file name is kept. */
export function readAssets(answer) {
  if (!Array.isArray(answer)) return null;
  return Object.freeze(answer.filter((r) => isObject(r) && typeof r.id === 'string' && typeof r.kind === 'string').map((r) => Object.freeze({ id: r.id, kind: r.kind, url: localMediaUrl(r.url), consent: consentOf(r.voice_consent) })));
}

/**
 * The voice clip from GET /api/settings/voice-ref and the asset rows: { state: 'saved' | 'none' | 'unknown', id, day, words, consent }, consent being 'given' | 'none' | 'unlisted' (the clip is not among the rows the app lists) | 'unknown' (the rows could not be read).
 * "saved" only when the app said ready === true and named the clip; ready === false is "none"; anything else is "unknown".
 */
export function readRef(answer, rows, { timeZone } = {}) {
  if (!isObject(answer) || typeof answer.ready !== 'boolean') return Object.freeze({ state: 'unknown', id: null, day: '', words: '', consent: 'unknown' });
  if (!answer.ready) return Object.freeze({ state: 'none', id: null, day: '', words: clip(answer.transcript, TRANSCRIPT_MAX), consent: 'unknown' });
  const id = typeof answer.assetId === 'string' && ASSET_ID.test(answer.assetId) ? answer.assetId : null;
  const row = id && rows ? rows.find((r) => r.id === id && r.kind === 'voice_ref') : null;
  return Object.freeze({ state: id ? 'saved' : 'unknown', id, day: day(answer.createdAt, timeZone), words: clip(answer.transcript, TRANSCRIPT_MAX), consent: row ? row.consent : rows ? 'unlisted' : 'unknown' });
}

/** The photo from the setting that names it (GET /api/settings, presenter.photoAssetId) and the asset rows: { state: 'none' | 'set' | 'unknown', id, url, consent, found }. */
export function readPhoto(settingsAnswer, rows) {
  const presenter = isObject(settingsAnswer?.settings) ? settingsAnswer.settings.presenter : undefined;
  const raw = isObject(presenter) ? presenter.photoAssetId : undefined;
  if (raw === undefined || raw === null || raw === '') return Object.freeze({ state: isObject(settingsAnswer?.settings) ? 'none' : 'unknown', id: null, url: null, consent: 'unknown', found: false });
  if (typeof raw !== 'string' || !ASSET_ID.test(raw)) return Object.freeze({ state: 'unknown', id: null, url: null, consent: 'unknown', found: false });
  const row = rows ? rows.find((r) => r.id === raw && r.kind === 'presenter_photo') : null;
  return Object.freeze({ state: 'set', id: raw, url: row?.url ?? null, consent: row ? row.consent : rows ? 'unlisted' : 'unknown', found: Boolean(row) });
}

/** The voice model status from GET /api/voices/kokoro: 'ready' | 'missing' | 'unknown'. */
export const readModel = (answer) => (isObject(answer) && typeof answer.modelReady === 'boolean' ? (answer.modelReady ? 'ready' : 'missing') : 'unknown');

/** The Windows voices from GET /api/voices as { name, culture }, every one of them; null when the answer is not a list. */
export function readWindows(answer) {
  if (!Array.isArray(answer)) return null;
  return Object.freeze(answer.filter(isObject).map((v) => Object.freeze({ name: clip(v.name, 80), culture: clip(v.culture, 20) })).filter((v) => v.name));
}

// His languages: Hindi and English (India) come first and stand open.
const isMine = (code) => code === 'en-IN' || code === 'hi' || code.startsWith('hi-');
const rank = (code) => (code === '' ? 3 : !isMine(code) ? 2 : code === 'en-IN' ? 1 : 0);

function languageName(code, names) {
  try {
    const name = names.of(code);
    return name && name !== code ? name : '';
  } catch {
    return ''; // not a language code
  }
}

/** [{ code, label, open, names }]: his languages first, the others by name, the voices without a language last (code ''). */
export function voiceGroups(voices) {
  const names = new Intl.DisplayNames(['en'], { type: 'language', languageDisplay: 'standard' });
  const groups = new Map();
  for (const { name, culture } of voices) {
    const label = languageName(culture, names);
    const code = label ? culture : '';
    const group = groups.get(code) ?? { code, label, open: isMine(code), names: [] };
    groups.set(code, { ...group, names: [...group.names, name] });
  }
  return [...groups.values()].sort((a, b) => rank(a.code) - rank(b.code) || a.label.localeCompare(b.label));
}

export const READY_IDS = Object.freeze(['localAi', 'speech', 'ffmpeg']);
/** GET /api/production/tools as { localAi, speech, ffmpeg }: true or false each, or null when the answer is not the three checks. */
export function readReady(answer) {
  if (!isObject(answer) || !READY_IDS.every((id) => typeof answer[id]?.ready === 'boolean')) return null;
  return Object.freeze(Object.fromEntries(READY_IDS.map((id) => [id, answer[id].ready]))); // the app's notes are written for a builder
}

/** The animated presenter from GET /api/presenter/animated/status: 'ready' | 'none' | 'unknown'. Folder and program names are never kept. */
export const readRig = (answer) => (isObject(answer) && typeof answer.configured === 'boolean' ? (answer.configured ? 'ready' : 'none') : 'unknown');

// ---------- brand memory ----------
export const MEMORY_FIELDS = Object.freeze(['doList', 'avoidList', 'vocabulary', 'notes']);
const MAX_LINES = 60;
const MAX_LINE = 400;
const MAX_NOTES = 4000;

/** The saved brand memory as it is shown: { list: [{ name, lines }] } for a fixed set of four names. A damaged value is an empty list, never a guess. */
export function memorySummary(memory) {
  const m = isObject(memory) ? memory : {};
  return Object.freeze(MEMORY_FIELDS.map((name) => {
    const value = Object.hasOwn(m, name) ? m[name] : undefined;
    const lines = name === 'notes'
      ? (typeof value === 'string' && value.trim() ? [value.trim().slice(0, MAX_NOTES)] : [])
      : (Array.isArray(value) ? value.filter((l) => typeof l === 'string' && l.trim()).map((l) => l.trim().slice(0, MAX_LINE)).slice(0, MAX_LINES) : []);
    return Object.freeze({ name, lines: Object.freeze(lines) });
  }));
}

// ---------- errors ----------
/** Which sentence an error gets (errors.<kind>): decided by its code and status only, never by the app's own words. */
export function kindOf(err) {
  const code = err?.code;
  if (code === 'laptop_only') return 'laptop';
  if (code === 'csrf' || code === 'bad_origin') return 'stale';
  if (code === 'offline' || code === 'timeout') return 'offline';
  if (code === 'payload_too_large' || err?.status === 413) return 'tooBig';
  if (code === 'validation_failed') return 'rejected';
  return 'other';
}
