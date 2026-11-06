// R4-V2 P6-B3 (wave 4): "Later" survives a reload. Where it is kept: THIS BROWSER's localStorage (key pp-ideas-later), a short list of topic ids in the
// order he deferred them. Nothing is sent to the server: v1 had no "Later" at all (it is new in v2), and the topics table has no field for it, so a
// per-browser list is the honest place (another browser or phone has its own list). Blocked or full storage never throws: Later then lasts for the visit.
// Pure functions plus two storage helpers that take the storage as an argument (tests pass a fake).
export const LATER_KEY = 'pp-ideas-later';
const CAP = 200; // the server sends at most 200 topics, so a longer list could only hold ids that are gone

/** The ideas with the deferred ones moved to the back, in the order he deferred them. An id that is not in the list is ignored. */
export function applyLater(ideas, laterIds) {
  const byId = new Map(ideas.map((i) => [i.id, i]));
  const back = laterIds.map((id) => byId.get(id)).filter(Boolean);
  const queued = new Set(back.map((i) => i.id));
  return [...ideas.filter((i) => !queued.has(i.id)), ...back];
}

/** Deferring an idea again moves it to the end; the list is kept short. */
export const rememberLater = (ids, id) => [...ids.filter((x) => x !== id), id].slice(-CAP);
export const forgetLater = (ids, id) => ids.filter((x) => x !== id);
/** Only ids that are still in the list of ideas. */
export const pruneLater = (ids, ideas) => { const live = new Set(ideas.map((i) => i.id)); return ids.filter((id) => live.has(id)); };

export function readLater(storage) {
  try {
    const value = JSON.parse(storage?.getItem(LATER_KEY) ?? '[]');
    return Array.isArray(value) ? value.filter((id) => typeof id === 'string').slice(-CAP) : [];
  } catch { return []; }
}

/** true when saved; false when the browser refused (the page goes on without it). */
export function writeLater(storage, ids) {
  try {
    if (!storage) return false;
    storage.setItem(LATER_KEY, JSON.stringify(ids));
    return true;
  } catch { return false; }
}
