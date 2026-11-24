// R5 P3a: the text rules. What may reach a model (scrub), what a reason may hold (unsafeKind, plainText), and the
// spelling-only rule for caption text (D4). Pure: strings in, strings out.

const SHAPES = Object.freeze([
  ['markup', /<\/?[a-z!?][^>]*>?|&(?:#\d+|#x[\da-f]+|[a-z]{2,8});/i],
  ['email', /[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+/],
  ['link', /\b(?:https?|ftp|file|data|javascript|vbscript):\S*|\bwww\.\S*|\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|net|org|io|dev|app|ai|xyz|info|ly)\b\S*|\b[a-z0-9-]+(?:\.[a-z0-9-]+)+\/\S*/i],
  ['path', /(?<=^|[\s("'`=])(?:[a-z]:[\\/][^\r\n]*|\\\\[^\r\n]*|\.{1,2}[\\/]\S*|~[\\/]\S*|\/[\w.-]+\/\S*|\/(?:etc|usr|var|home|tmp|bin|root|mnt)\b\S*)/i],
  ['token', /\b(?:sk|pk|rk|ghp|gho|ghu|ghs|xox[abprs]|AIza|ya29|AKIA)[-_.A-Za-z0-9]{8,}|\b[A-Za-z0-9+/_=-]{40,}/],
]);
// Control and format characters (zero-width, bidi, BOM) are invisible in a line and never useful in a caption or a reason; tabs and line breaks become a space.
const INVISIBLE = /[\p{Cc}\p{Cf}]/gu;
const REMOVED = '[removed]';

const textOf = (value) => (typeof value === 'string' ? value : '');
const tidy = (text) => text.replace(INVISIBLE, (c) => (/\s/.test(c) ? ' ' : '')).replace(/\s+/g, ' ').trim();
const EVERYWHERE = SHAPES.map(([, re]) => new RegExp(re.source, `${re.flags}g`));
// A text is cut to a few times its allowed length before any pattern runs: a huge answer cannot make a pattern slow.
const DETECT_MAX = 2000;
const head = (text, max) => textOf(text).slice(0, max * 4 + 64).normalize('NFKC');

/** 'markup' | 'link' | 'email' | 'path' | 'token' for the first kind of unsafe content in a text, else null. */
export function unsafeKind(text) {
  const t = textOf(text).slice(0, DETECT_MAX).normalize('NFKC');
  return SHAPES.find(([, re]) => re.test(t))?.[0] ?? null;
}

const replaceUnsafe = (text, replacement) => EVERYWHERE.reduce((out, re) => out.replace(re, replacement), text);

/** A text for a model: emails, links, paths, tokens and markup removed, invisible characters dropped, spaces tidied, capped. */
export function scrub(text, max) {
  return tidy(replaceUnsafe(head(text, max), REMOVED)).slice(0, max);
}

/** A text for the screen: the same removed, without a marker, and no angle bracket left. */
export function plainText(text, max) {
  return tidy(replaceUnsafe(head(text, max), '').replace(/[<>]/g, '')).slice(0, max);
}

/**
 * May this text be burned into a video as a caption? Plain text only: nothing `unsafeKind` finds, no subtitle override
 * tag or escape (`{...}`, backslash), no angle bracket or bar, no invisible character, and not the removed marker.
 */
export function isPlainCaption(text) {
  return typeof text === 'string' && unsafeKind(text) === null && !/[<>{}\\|]|\[removed\]|[\p{Cc}\p{Cf}]/u.test(text);
}

const normal = (t) => textOf(t).normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
const digitsOf = (t) => (textOf(t).normalize('NFKC').match(/\p{N}+/gu) ?? []).join(',');

function distance(a, b) {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i += 1) {
    const row = [i];
    for (let j = 1; j <= b.length; j += 1) row.push(Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)));
    prev = row;
  }
  return prev[b.length];
}

const MAX_COMPARED = 1000; // letters: a caption is at most 400, and the comparison is quadratic
const MAX_SHARE = 0.3; // of the letters, over the whole caption
const MAX_WORD_EDITS = 2; // letters, in any one word

/**
 * D4: may this caption text replace that one? Spelling only: the same numbers; at most 30% of the letters changed; and either
 * the same number of words with no word changed by more than two letters (so "love" never becomes "hate"), or one word
 * joined or split ("every one" / "everyone") with the letters otherwise within one (so a word is never dropped or added).
 */
export function isSpellingOnly(before, after) {
  const a = normal(before);
  const b = normal(after);
  if (!a || !b || a.length > MAX_COMPARED || b.length > MAX_COMPARED || digitsOf(before) !== digitsOf(after)) return false;
  const wa = a.split(' ');
  const wb = b.split(' ');
  if (Math.abs(wa.length - wb.length) > 1) return false;
  if (distance(a, b) / Math.max(a.length, b.length) > MAX_SHARE) return false;
  if (wa.length !== wb.length) return distance(a.replaceAll(' ', ''), b.replaceAll(' ', '')) <= 1;
  return wa.every((w, i) => distance(w, wb[i]) <= MAX_WORD_EDITS);
}
