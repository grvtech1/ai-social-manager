// App v5 W1.4 "Never lose typing": unsaved typing kept in the browser (localStorage) until it is saved, one key per video + field:
//   asm.v5.draft.<contentId>.<field>  ->  { text, base, at }   (base = hash of the saved text he typed over, at = ms)
// Only script line text, caption text, the numbers typed on Results for one check-in (numbers-<label>), the Make "What the clip shows" text (shot-<lineId>), one picture-post slide's text (slide-<n>-<key>), the picture post's undo history, what he set in "Use my own file" (ownfile-<lineId>) the words and note of a new script line (newline-words, newline-note) and a note on a finished video (note-new, note-<noteId>) can be kept: any other field name is refused, so no token, password or key can land here.
// A draft expires after 7 days (dropped when read, and by sweep). Every storage call is guarded: a full or switched-off storage never
// breaks typing, it only means nothing is kept. Storage and clock are handed in, so this runs under node --test.
export const DRAFT_PREFIX = 'asm.v5.draft.';
export const DRAFT_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_TEXT = 6000; // the longest field is the YouTube description (4900)
const MAX_HISTORY = 120_000; // a picture post's undo history (up to 20 whole documents), kept so a reload keeps it
const ID = /^[\w-]{1,80}$/;
const FIELD = /^(?:caption|hashtags|title|description|history|numbers-\d{1,4}h|ownfile-[\w-]{1,60}|newline-(?:words|note)|slide-\d-[A-Za-z]{1,24}|line-[\w-]{1,60}|shot-[\w-]{1,60}|note-[\w-]{1,60})$/;

/** A short fingerprint (FNV-1a) of the saved text: tells "the saved text changed" without keeping a second copy of it. */
export function hashOf(text) {
  let h = 0x811c9dc5;
  for (const ch of String(text ?? '')) {
    h ^= ch.codePointAt(0);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16);
}

export const draftKey = (contentId, field) => (ID.test(String(contentId)) && FIELD.test(String(field)) ? `${DRAFT_PREFIX}${contentId}.${field}` : null);

function parse(raw) {
  try {
    const v = JSON.parse(raw);
    return typeof v?.text === 'string' && typeof v.base === 'string' && Number.isFinite(v.at) ? v : null;
  } catch {
    return null;
  }
}

/** Runs a storage call; a throw (quota, storage off) gives `fallback` instead of breaking the screen. */
const guarded = (fn, fallback) => {
  try { return fn(); } catch { return fallback; }
};

/** The window's localStorage, or null when there is none or the browser refuses it (private mode, storage switched off). */
export const browserStorage = (scope = globalThis) => guarded(() => scope.localStorage ?? null, null);

export function createDrafts({ storage, now = Date.now, ttlMs = DRAFT_TTL_MS }) {
  // A stamp in the future cannot be trusted (it would never expire): treat it like an old one.
  const expired = (v) => v.at > now() || now() - v.at > ttlMs;
  const remove = (key) => guarded(() => { storage.removeItem(key); }, undefined);

  /** Keeps `text` for this video + field. false = refused (unknown field, bad id, not text, too long) or not kept (storage trouble). */
  function save(contentId, field, text, baseline) {
    const key = draftKey(contentId, field);
    if (!key || !storage || typeof text !== 'string' || text.length > (field === 'history' ? MAX_HISTORY : MAX_TEXT)) return false;
    return guarded(() => { storage.setItem(key, JSON.stringify({ text, base: hashOf(baseline), at: now() })); return true; }, false);
  }

  /** { text, serverChanged } when there is typing to bring back over `serverText`; otherwise null (and an old or useless one is removed). */
  function read(contentId, field, serverText) {
    const key = draftKey(contentId, field);
    if (!key || !storage) return null;
    const raw = guarded(() => storage.getItem(key), null);
    if (raw === null) return null;
    const v = parse(raw);
    if (!v || expired(v) || v.text === String(serverText ?? '')) { remove(key); return null; }
    return { text: v.text, serverChanged: v.base !== hashOf(serverText) };
  }

  function clear(contentId, field) {
    const key = draftKey(contentId, field);
    if (key && storage) remove(key);
  }

  const draftKeys = () => guarded(() => Array.from({ length: storage.length }, (_, i) => storage.key(i)), [])
    .filter((k) => typeof k === 'string' && k.startsWith(DRAFT_PREFIX));

  /** Drops the drafts of the fields that match `of` unless `keep(contentId, field)` says they are still wanted. */
  function prune(of, keep) {
    if (!storage) return;
    for (const key of draftKeys()) {
      const [contentId, field] = key.slice(DRAFT_PREFIX.length).split('.');
      if (of.test(field) && !keep(contentId, field)) remove(key);
    }
  }

  /** Drops every expired or unreadable draft; other keys are not touched. Returns how many were removed. */
  function sweep() {
    if (!storage) return 0;
    const stale = draftKeys().filter((k) => { const v = parse(guarded(() => storage.getItem(k), null)); return !v || expired(v); });
    stale.forEach(remove);
    return stale.length;
  }

  return Object.freeze({ save, read, clear, prune, sweep });
}
