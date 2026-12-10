import { sha256 } from '../core/util.js';

/**
 * A short fingerprint of the words of one line: lower case, punctuation turned into a space, spaces collapsed, then the first
 * 16 hex of sha256. A look saved for a line is only trusted while the line still has this fingerprint (a rewrite can reuse
 * scene ids for new sentences). Letters of any script (Hindi too) and digits stay.
 */
export function lineHash(narration) {
  const words = String(narration ?? '')
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
    .trim();
  return sha256(words).slice(0, 16);
}
