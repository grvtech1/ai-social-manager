// App v5 Comments: what he put in Later, kept in this browser (the server has no such status). Only comment ids, never a word of them.
// A full or switched-off storage only means nothing is remembered. Storage is handed in, so this runs under node --test.
export const LATER_KEY = 'asm.v5.comments.later';
const MAX_IDS = 300;
const isId = (id) => typeof id === 'string' && id.length > 0 && id.length <= 80;
const clean = (ids) => Object.freeze([...new Set(ids.filter(isId))].slice(-MAX_IDS));

export function readLater(storage) {
  try {
    const kept = JSON.parse(storage.getItem(LATER_KEY));
    return clean(Array.isArray(kept) ? kept : []);
  } catch {
    return clean([]);
  }
}

export function saveLater(storage, ids) {
  const kept = clean(ids);
  try {
    if (kept.length) storage.setItem(LATER_KEY, JSON.stringify(kept));
    else storage.removeItem(LATER_KEY);
  } catch { /* storage is full or switched off: Later still works until the page is loaded again */ }
  return kept;
}
