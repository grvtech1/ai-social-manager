// Results: typed numbers that are not saved yet, one entry per post and check-in, so that leaving Results loses nothing. They are kept for
// a few hours only, counted from the first number typed: the server dates a reading when it is saved, so an old number must not be sent.
import { createDrafts } from '../../core/drafts.js';

export const NUMBERS_KEPT_MS = 3 * 60 * 60 * 1000;
const NOTHING = Object.freeze({ values: Object.freeze({}), since: null, restored: false });

const fieldOf = item => `numbers-${item.label}`;
const keyOf = item => `${item.postId} ${item.label}`;
const filled = values => Object.values(values).some(value => value !== '');

function storedOf(text) {
  try {
    const stored = JSON.parse(text);
    return stored?.values && Number.isFinite(stored.since) ? stored : null;
  } catch {
    return null;
  }
}

export function createNumberDrafts({ storage, now = Date.now }) {
  const kept = createDrafts({ storage, now, ttlMs: NUMBERS_KEPT_MS });
  const typed = new Map(); // what is typed while this page is open: the storage may be full or switched off

  const old = entry => entry.since !== null && now() - entry.since > NUMBERS_KEPT_MS;
  const forget = item => kept.clear(item.postId, fieldOf(item));
  const drop = item => {
    typed.delete(keyOf(item));
    forget(item);
  };
  const load = item => {
    const stored = storedOf(kept.read(item.postId, fieldOf(item), '')?.text);
    if (!stored) return NOTHING;
    const entry = { values: stored.values, since: stored.since, restored: true };
    if (!old(entry)) return entry;
    forget(item);
    return NOTHING;
  };
  const held = item => {
    if (!typed.has(keyOf(item))) typed.set(keyOf(item), load(item));
    return typed.get(keyOf(item));
  };
  /** The entry to show or send: one that grew old while the page was open is dropped. */
  const fresh = item => {
    if (!old(held(item))) return held(item);
    drop(item);
    return NOTHING;
  };

  return Object.freeze({
    drop,
    get: item => fresh(item).values,
    has: item => filled(fresh(item).values),
    /** When the first of these numbers was typed, if they came back from an earlier visit; otherwise null. */
    typedAt: item => (fresh(item).restored ? fresh(item).since : null),
    /** True when what is in the boxes is too old to be sent. */
    stale: item => old(held(item)),
    set(item, name, value) {
      const before = held(item);
      const values = { ...before.values, [name]: value };
      if (!filled(values)) {
        typed.set(keyOf(item), NOTHING);
        forget(item);
        return;
      }
      const since = before.since ?? now();
      typed.set(keyOf(item), { values, since, restored: before.restored });
      // A full storage must not keep the shorter value of a moment ago.
      if (!kept.save(item.postId, fieldOf(item), JSON.stringify({ values, since }), '')) forget(item);
    },
    /** `rows`: the check-ins that are due now. Typing for any other one is dropped. */
    keep(rows) {
      const due = new Set(rows.map(keyOf));
      for (const key of typed.keys()) if (!due.has(key)) typed.delete(key);
      kept.prune(/^numbers-/, (postId, field) => rows.some(row => row.postId === postId && fieldOf(row) === field));
    },
  });
}
