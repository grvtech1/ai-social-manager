// Text shown on a card in the video, made plain: one line, no tags, no control or invisible format characters (ZWJ and
// ZWNJ stay: Indic scripts need them), whitespace collapsed, at most `max` UTF-16 units. null when nothing is left.
// Inserts' text can come from an AI (the P1C first pass), so it is cleaned on the server, never trusted.

const ZWNJ_ZWJ = /[‌‍]/u;
const CONTROL_OR_FORMAT = /[\p{Cc}\p{Cf}]/gu;

export function cleanCardText(value, max = 120) {
  if (typeof value !== 'string') return null;
  const text = value
    .replace(/<\/?[a-zA-Z!][^>]*>/g, ' ')
    .replace(/[<>]/g, ' ')
    .replace(CONTROL_OR_FORMAT, (ch) => (ZWNJ_ZWJ.test(ch) ? ch : /\p{Cc}/u.test(ch) ? ' ' : ''))
    .replace(/\s+/g, ' ')
    .trim();
  return text ? cutUtf16(text, max).trim() || null : null;
}

/** At most `max` UTF-16 units (what a JS string length and the editor schema count), never half of a character. */
function cutUtf16(text, max) {
  let out = '';
  for (const ch of text) {
    if (out.length + ch.length > max) break;
    out += ch;
  }
  return out;
}
