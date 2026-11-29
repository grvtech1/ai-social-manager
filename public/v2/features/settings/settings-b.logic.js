// R4-V2 P7-S2: the pure rules of Settings part 2 (Voice and video, Brand and look, Publishing rules) and of the save bar.
// No DOM, no network, no imports: this runs under node --test. The edit store is what "Save N changes" counts: a field is a change only
// while it differs from what was last saved, so typing the old value back removes the change and the bar goes away.
const DANGEROUS = new Set(['__proto__', 'prototype', 'constructor']);
const HEX_COLOUR = /^#[0-9a-f]{6}$/i;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const MEMORY = 'memory.';

export const SECTIONS = Object.freeze(['accounts', 'brand', 'voice', 'ai', 'rules', 'system']);
export const OWN_SECTIONS = Object.freeze(['brand', 'voice', 'rules']); // S2 draws these; S1 draws accounts, ai and system
export const DEFAULT_SECTION = 'accounts';

// The v1 Setup tab each section opens at, and the v1 tabs that live in each section (the same table as core/routes.js, F2).
const SECTION_TAB = new Map([['accounts', 'connections'], ['brand', 'creator'], ['voice', 'production'], ['ai', 'ai'], ['rules', 'publishing'], ['system', 'operations']]);
const TAB_SECTION = new Map([
  ['connections', 'accounts'], ['phone', 'accounts'], ['creator', 'brand'], ['memory', 'brand'], ['theme', 'brand'], ['production', 'voice'],
  ['ai', 'ai'], ['secrets', 'ai'], ['publishing', 'rules'], ['comment-dm', 'rules'], ['operations', 'system'], ['advanced', 'system'],
]);

export const isSection = (name) => SECTIONS.includes(name);
export const isOwn = (name) => OWN_SECTIONS.includes(name);
export const sectionOf = (rest = []) => (isSection(rest[0]) ? rest[0] : DEFAULT_SECTION);

/** The v1 Setup tab that draws `section` until its v2 page exists. A ?tab= of the same section is kept. */
export function legacyTabFor(section, params = {}) {
  return TAB_SECTION.get(params.tab) === section ? params.tab : SECTION_TAB.get(section);
}

// ---------- paths ----------
function parts(path) {
  const list = String(path).split('.');
  if (list.some((p) => p === '' || DANGEROUS.has(p))) throw new TypeError(`settings path "${path}" is not allowed`);
  return list;
}

export const getPath = (obj, path) => String(path).split('.').reduce((o, k) => (o === null || o === undefined || DANGEROUS.has(k) ? undefined : o[k]), obj);

/** A copy of `obj` with `path` set; branches that did not change are shared with the original. */
export function setPath(obj, path, value) {
  const [head, ...rest] = parts(path);
  const base = obj && typeof obj === 'object' ? obj : {};
  return { ...base, [head]: rest.length ? setPath(base[head], rest.join('.'), value) : value };
}

// ---------- values ----------
export const sameValue = (a, b) => (Array.isArray(a) && Array.isArray(b) ? a.length === b.length && a.every((x, i) => x === b[i]) : a === b);

/** What a control's text becomes. `error` is a key (number, range, time, colour, lineLength) the view turns into words, or null. */
export function parseControl(kind, raw, def = {}) {
  if (kind === 'number') {
    const text = String(raw ?? '').trim();
    const n = text === '' ? NaN : Number(text);
    if (!Number.isFinite(n)) return { value: raw, error: 'number' };
    if ((def.min !== undefined && n < def.min) || (def.max !== undefined && n > def.max)) return { value: n, error: 'range' };
    return { value: n, error: null };
  }
  if (kind === 'time') return TIME.test(String(raw)) ? { value: String(raw), error: null } : { value: raw, error: 'time' };
  if (kind === 'color') return HEX_COLOUR.test(String(raw)) ? { value: String(raw), error: null } : { value: raw, error: 'colour' };
  if (kind === 'lines') {
    const value = String(raw ?? '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const bad = value.some((l) => (def.lineMin !== undefined && l.length < def.lineMin) || (def.lineMax !== undefined && l.length > def.lineMax));
    return { value, error: bad ? 'lineLength' : null };
  }
  if (kind === 'switch') return { value: Boolean(raw), error: null };
  if (kind === 'multi') {
    const picked = new Set(raw ?? []);
    return { value: (def.options ?? [...picked]).filter((o) => picked.has(o)), error: null };
  }
  return { value: String(raw ?? ''), error: null };
}

/** The text a control starts with. */
export function formatControl(kind, value) {
  if (kind === 'lines') return Array.isArray(value) ? value.join('\n') : '';
  return value === null || value === undefined ? '' : String(value);
}

// ---------- the edit store ----------
// Nothing saved and nothing typed are the same thing: a text box emptied again, or an empty list where no list was stored.
const blank = (v) => v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0);
const isMemory = (path) => String(path).startsWith(MEMORY);
const freeze = (o) => Object.freeze(structuredClone(o ?? {}));

/**
 * createEditStore({ settings, memory }): the unsaved changes of the page. The baseline is a private frozen copy. Every change replaces the
 * Map (the store never mutates one it has handed out). `subscribe(fn(count, previous))` is called only when the count changes.
 */
export function createEditStore(initial) {
  let base = { settings: freeze(initial?.settings), memory: freeze(initial?.memory) };
  let edits = new Map();
  const listeners = new Set();

  const baselineValue = (path) => (isMemory(path) ? base.memory[path.slice(MEMORY.length)] : getPath(base.settings, path));
  const emit = (previous) => { if (edits.size !== previous) for (const fn of [...listeners]) fn(edits.size, previous); };

  function apply(path, value, error = null) {
    parts(path);
    const previous = edits.size;
    const next = new Map(edits);
    const saved = baselineValue(path);
    if (!error && (sameValue(value, saved) || (blank(value) && (saved === undefined || saved === null)))) next.delete(path);
    else next.set(path, Object.freeze({ value, error }));
    edits = next;
    emit(previous);
    return edits.size;
  }

  return Object.freeze({
    apply,
    baselineValue,
    count: () => edits.size,
    entries: () => new Map(edits),
    errors: () => [...edits].filter(([, e]) => e.error).map(([path, e]) => ({ path, error: e.error })),
    discard() { const previous = edits.size; edits = new Map(); emit(previous); },
    /** The saved values become the truth; an edit that now equals them is no longer a change. */
    rebase(saved) {
      const previous = edits.size;
      base = { settings: freeze(saved?.settings), memory: freeze(saved?.memory) };
      edits = new Map([...edits].filter(([path, e]) => e.error || !sameValue(e.value, baselineValue(path))));
      emit(previous);
    },
    settings: () => base.settings,
    memory: () => base.memory,
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
  });
}

/** What the save sends: the changed settings as a nested patch, and (if any changed) the whole brand memory, which the server replaces. */
export function buildPatch(store) {
  let settings = null;
  let memory = null;
  for (const [path, { value }] of store.entries()) {
    if (isMemory(path)) memory = { ...(memory ?? store.memory()), [path.slice(MEMORY.length)]: value };
    else settings = setPath(settings ?? {}, path, value);
  }
  // Coupling: the mode drives publishing.auto.enabled (no longer on the form), so the server cannot keep "auto mode but off".
  // Any save that touches the mode or an automatic rule sends it, from the pending mode or else the saved one, which also
  // repairs an old stored "auto but off" state.
  const pub = settings?.publishing;
  if (pub && (pub.mode !== undefined || pub.auto !== undefined)) {
    const mode = pub.mode !== undefined ? pub.mode : store.baselineValue('publishing.mode');
    settings = setPath(settings, 'publishing.auto.enabled', mode === 'auto');
  }
  return { settings, memory };
}

/** A field's value as the page has it now: the pending edit when there is a valid one, else the saved value. */
export function valueNow(store, path) {
  const edit = store.entries?.().get(path);
  return edit && !edit.error ? edit.value : store.baselineValue(path);
}

/**
 * Returns whether a field should be visible given the current values.
 * `showIf: { path, in: [...] }` hides the field when valueOf(path) is not in the list.
 * No showIf → always visible.
 */
export function isShown(def, valueOf) {
  if (!def.showIf) return true;
  const current = valueOf(def.showIf.path);
  return Array.isArray(def.showIf.in) && def.showIf.in.includes(current);
}

// ---------- uploads ----------
// The server's refusals of a voice clip upload (src/web/api-voice-ref.js), told apart by their words so the page can say them in simple English.
const UPLOAD_ERRORS = Object.freeze([
  ['consent', /voice_consent|own voice/i],
  ['transcriptLong', /transcript is too long/i],
  ['transcriptNeeded', /transcript .*required|must not be empty/i],
  ['fileType', /must be a \.wav or \.mp3/i],
  ['fileContent', /does not match its extension/i],
]);
/** Which plain sentence an upload refusal gets: consent, transcriptNeeded, transcriptLong, fileType, fileContent, or other. */
export const uploadErrorKey = (message) => UPLOAD_ERRORS.find(([, re]) => re.test(String(message ?? '')))?.[0] ?? 'other';

// ---------- the phone ----------
// The server refuses settings writes from the phone address; the page asks the same question first and shows a read-only page.
// The question is shared with Today (it shows Release unavailable on the phone), so it lives in shared/laptop-host.js.
export { isLaptopHost } from '../../shared/laptop-host.js';
