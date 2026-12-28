// UI3 step 8 S3: the changes that were clicked and have no answer from the server yet. Pure and immutable: every call gives a new list.
// The screen shows the server's document with these predicted on top, in the order they were clicked (see optimistic.model.js). An entry is an object with its
// own identity, so the answer to one command (saved, refused or lost) takes away only that command's prediction.
import { predictAll } from './optimistic.model.js';

/** A pending change for one press: its commands, sent together (compare entries with ===). */
export const entryOf = (commands) => Object.freeze({ commands });
export const addPending = (list, entry) => Object.freeze([...list, entry]);
export const dropPending = (list, entry) => Object.freeze(list.filter((e) => e !== entry));
export const hasPending = (list, entry) => list.includes(entry);
/** The server's document with every pending change predicted on top, in order. */
export const replay = (doc, list) => list.reduce((shown, e) => predictAll(shown, e.commands), doc);
