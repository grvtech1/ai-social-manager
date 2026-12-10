// Text shown on a card in the video, made plain: one line, no tags, no control or invisible format characters (ZWJ and
// ZWNJ stay: Indic scripts need them), whitespace collapsed, at most `max` characters. null when nothing is left.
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
  return text ? [...text].slice(0, max).join('').trim() : null;
}
