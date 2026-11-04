// Text guards for anything that ends up drawn on a 3D slab. Browser + Node safe, no imports.
// A label is data: it is drawn as glyph shapes, never given to the page as markup. These helpers only make sure the
// data is clean (no control or invisible direction characters) before it is counted, capped and sent.

// Removed: C0 and C1 controls, DEL, line and paragraph separators, zero-width and direction marks, direction
// overrides and isolates, the byte-order mark. Written as code points in a string so no invisible character sits in
// this file.
const INVISIBLE = new RegExp(
  '[\\u0000-\\u001f\\u007f-\\u009f\\u2028\\u2029\\u200b-\\u200f\\u202a-\\u202e\\u2066-\\u2069\\ufeff]',
  'g',
);

/** `value` as text with every control and invisible character removed (never throws; null becomes ''). */
export function stripControl(value) {
  return String(value ?? '').replace(INVISIBLE, '');
}

/** Cleaned, trimmed text cut to `max` characters. */
export function sanitizeText(value, max = 40) {
  return stripControl(value).trim().slice(0, Math.max(0, max));
}
