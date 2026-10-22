// Extracts seekable timestamps from critic and QC detail strings so the review player
// can show a chip for each time mentioned. The critic writes all times through sec():
//   sec(t) => `${Number(t).toFixed(2)} s`   e.g. "22.70 s"
// Patterns seen in the detail strings:
//   single  — "22.70 s"          (emptyFramesOnCuts, brollCheck, etc.)
//   range   — "22.70 s to 23.10 s"  (transitionsCheck double-exposures)
//   prefixed — "at 22.70 s"      (brollCheck, storyCheck, wordEndsCheck)
// All of them share the same token shape: one or more digits, a dot, one or more digits,
// then " s".  We collect every occurrence of that shape, de-duplicate by exact value, and
// sort ascending so the chips run left-to-right through the video.

const TIME_RE = /(\d+\.\d+) s/g;

/**
 * Parse every time value from a critic / QC detail string.
 * @param {string} text - the check's detail field
 * @returns {{ t: number, label: string }[]} sorted, de-duplicated
 */
export function extractTimestamps(text) {
  if (!text) return [];
  const seen = new Map();
  for (const m of String(text).matchAll(TIME_RE)) {
    const t = parseFloat(m[1]);
    if (!seen.has(t)) seen.set(t, { t, label: `${m[1]} s` });
  }
  return [...seen.values()].sort((a, b) => a.t - b.t);
}
