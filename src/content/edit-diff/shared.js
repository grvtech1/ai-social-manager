// Small pure helpers shared by the diff modules.
import { canonicalJson } from '../../core/util.js';

/** Deep equality by canonical JSON (key order and undefined fields do not matter). */
export const sameValue = (a, b) => canonicalJson(a) === canonicalJson(b);

/** Seconds are kept to the millisecond so float noise never shows up in a diff. */
export const round3 = (n) => Math.round(n * 1000) / 1000;

/** Ranges {from, to} sorted and joined where they touch or overlap (new objects). */
export function mergeRanges(ranges) {
  const out = [];
  for (const r of [...ranges].sort((a, b) => a.from - b.from)) {
    const last = out.at(-1);
    if (last && r.from <= last.to) out[out.length - 1] = { from: last.from, to: Math.max(last.to, r.to) };
    else out.push({ from: r.from, to: r.to });
  }
  return out;
}

/** undefined becomes null so every value in an item is plain JSON. */
export const orNull = (value) => (value === undefined ? null : value);

/**
 * The common shape of a diff item. `at` says where the change sits (see clock.js); the index turns it into
 * oldRange and newRange and drops it.
 */
export const makeItem = (fields) => ({ sceneId: null, before: null, after: null, command: null, ...fields });
