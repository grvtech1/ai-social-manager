// Shared word normaliser for the moves subsystem.
//
// Both the director (rules.js) and the render hook (index.js) use this function
// to match anchor phrases against transcript words. Using one function means a
// word tokenised as "hazaar।" in ASR will always equal the phrase token "hazaar"
// whether checked at direction time or render time.
//
// Rules (M4):
//   1. NFC normalise Unicode (canonical form for Devanagari composition)
//   2. Lowercase
//   3. Strip Devanagari sentence-ending characters: danda (।), double danda (॥)
//   4. Strip Unicode ellipsis (…) and ASCII ellipsis (...)
//   5. Strip leading and trailing ASCII punctuation: . , ! ? ; : ' " ( ) [ ] { }
//   6. Preserve digits, decimal points within numbers, hyphens within words

/**
 * Normalise a single word token for phrase matching.
 * @param {string} text
 * @returns {string}
 */
export function normaliseWord(text) {
  return String(text ?? '')
    .normalize('NFC')
    .toLowerCase()
    // Devanagari danda and double danda
    .replace(/[।॥]/g, '')
    // Ellipsis characters
    .replace(/…|\.{2,}/g, '')
    // Leading punctuation
    .replace(/^[.,!?;:'"()[\]{}\-]+/, '')
    // Trailing punctuation
    .replace(/[.,!?;:'"()[\]{}\-]+$/, '')
    .trim();
}
