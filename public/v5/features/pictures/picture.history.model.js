// UI3 step 9 (S4): undo and redo as whole snapshots of the document. Pure and immutable: every call returns a new frozen history and leaves the old one alone.
// A history is { past, present, future }; at most HISTORY_CAP steps back. The server stays the only truth: an undo is one normal save of an older snapshot.
import { freezeDeep, sameDoc } from './picture.doc.model.js';

export const HISTORY_CAP = 20;

const make = (past, present, future) => Object.freeze({ past: Object.freeze(past.slice(-HISTORY_CAP)), present, future: Object.freeze(future.slice(0, HISTORY_CAP)) });

export const startHistory = (doc) => make([], doc, []);
export const canUndo = (h) => h.past.length > 0;
export const canRedo = (h) => h.future.length > 0;

/** The document he has now: a step is added only when it is different. A change after an undo drops what could be redone. */
export const commit = (h, doc) => (sameDoc(h.present, doc) ? h : make([...h.past, h.present], doc, []));

export const undo = (h) => (canUndo(h) ? make(h.past.slice(0, -1), h.past.at(-1), [h.present, ...h.future]) : h);
export const redo = (h) => (canRedo(h) ? make([...h.past, h.present], h.future[0], h.future.slice(1)) : h);

export const toJson = (h) => JSON.stringify({ past: h.past, present: h.present, future: h.future });

const isDoc = (d) => Boolean(d) && typeof d === 'object' && Array.isArray(d.slides) && d.slides.every((s) => s && typeof s === 'object' && !Array.isArray(s))
  && typeof d.caption === 'string' && Array.isArray(d.hashtags) && d.hashtags.every((t) => typeof t === 'string');

/** A history from what was kept in the browser, or null for anything that is not one (never trusted). Longer than the cap is cut. */
export function fromJson(text) {
  let v;
  try { v = JSON.parse(text); } catch { return null; }
  if (!v || !Array.isArray(v.past) || !Array.isArray(v.future) || !isDoc(v.present) || !v.past.every(isDoc) || !v.future.every(isDoc)) return null;
  return freezeDeep(make(v.past, v.present, v.future));
}
