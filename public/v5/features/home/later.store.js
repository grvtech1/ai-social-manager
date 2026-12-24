// App v5 Home: what he put off with "Later", kept in this browser so a reload does not bring it back on top. Only the item keys are kept (what
// it needs + the video's id), never a title. The stop is not kept: it can be released and made again while no page is open to see it. A full or
// switched-off storage only means nothing is remembered. Storage is handed in, so this runs under node --test.
import { STOPPED_ID } from './next.model.js';

export const LATER_KEY = 'asm.v5.later';
const MAX_KEYS = 100;
const isKey = (key) => typeof key === 'string' && key.length > 0 && key.length <= 200 && key !== STOPPED_ID;
const clean = (keys) => Object.freeze([...new Set(keys.filter(isKey))].slice(-MAX_KEYS));

/** The keys he put off, oldest press first; [] when nothing usable is stored. */
export function readLater(storage) {
  try {
    const kept = JSON.parse(storage.getItem(LATER_KEY));
    return clean(Array.isArray(kept) ? kept : []);
  } catch {
    return clean([]);
  }
}

/** Keeps the list. An empty list leaves nothing behind. */
export function saveLater(storage, keys) {
  const kept = clean(keys);
  try {
    if (kept.length) storage.setItem(LATER_KEY, JSON.stringify(kept));
    else storage.removeItem(LATER_KEY);
  } catch { /* storage is full or switched off: "Later" still works until the page is loaded again */ }
}
