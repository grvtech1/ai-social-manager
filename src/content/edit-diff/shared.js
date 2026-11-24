// Small pure helpers shared by the diff modules.
import { canonicalJson } from '../../core/util.js';

/** Deep equality by canonical JSON (key order and undefined fields do not matter). */
export const sameValue = (a, b) => canonicalJson(a) === canonicalJson(b);

/** Seconds are kept to the millisecond so float noise never shows up in a diff. */
export const round3 = (n) => Math.round(n * 1000) / 1000;

/** undefined becomes null so every value in an item is plain JSON. */
export const orNull = (value) => (value === undefined ? null : value);

/**
 * The common shape of a diff item. `at` says where the change sits (see clock.js); the index turns it into
 * oldRange and newRange and drops it.
 */
export const makeItem = (fields) => ({ sceneId: null, before: null, after: null, command: null, ...fields });
