// R5 P3a: the text rules. What may reach a model (scrub), what a reason may hold (unsafeKind, plainText), and the
// spelling-only rule for caption text (D4). Pure: strings in, strings out.
import { reveal } from './invisible.js';

// What is unsafe in a reason, a caption or a prompt, in the order it is looked for. Every pattern is linear in the text
// (starts are anchored at the start of a word, run or token, so a long text cannot make one quadratic).
// A path ends at the end of the path: a space belongs to it only when the next word still holds a slash ("My Documents\a.mp4").
const SHAPES = Object.freeze([
  ['markup', /<\/?[a-z!?][^>]*>?|&(?:#\d+|#x[\da-f]+|[a-z]{2,8});/i],
  ['email', /(?<![^\s@<>])[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+/],
  ['path', /[a-z]:(?:\\|\/(?!\/))(?:\S|[ \t](?=[^\s\\/]*[\\/]))*|(?<=^|[\s("'`=])(?:\\\\(?:\S|[ \t](?=[^\s\\/]*[\\/]))*|\.{1,2}[\\/]\S*|~[\\/]\S*|\/[\w.-]+\/\S*|\/(?:etc|usr|var|home|tmp|bin|root|mnt)\b\S*)/iu],
  // A link is the whole word it sits in: any scheme://, www., a named scheme, an IP address, file: to the end of the line,
  // or name.tld with a letters-only ending of 2+ ("evil.ru"); .js and .ts (Node.js, config.ts) are tech names, not addresses.
  ['link', /(?<!\S)\S*?(?:\bfile:[^\n]+|\bwww\.\S*|\b(?:https?|ftp|data|javascript|vbscript|mailto|tel|sms):\S+|:\/\/\S*|[\p{L}\p{M}\p{N}-]\.(?!(?:js|ts)(?!\p{L}))\p{L}{2,}(?!\p{L})\S*|\b\d{1,3}(?:\.\d{1,3}){3}\b\S*)/iu],
  ['token', /\b(?:sk|pk|rk|ghp|gho|ghu|ghs|xox[abprs]|AIza|ya29|AKIA)[-_.A-Za-z0-9]{8,}|\b[A-Za-z0-9+/_=-]{40,}/],
  ['token', /\bBearer\s{1,20}[\w.~+/=-]+/i],
  ['token', /(?<![\w-])[\w-]{8,}\.[\w-]{8,}\.[\w-]{8,}/], // three base64url parts: a JWT
]);
// Removed from what the model is told, but not a reason to refuse a text: file names with a media or archive ending, phone numbers.
const SCRUB_ONLY = Object.freeze([
  ['file', /(?<![^\s\\/:*?"<>|])[^\s\\/:*?"<>|]+\.(?:mp4|m4v|mov|avi|mkv|webm|wmv|flv|mpe?g|3gp|mp3|wav|m4a|aac|flac|ogg|opus|wma|aiff?|jpe?g|png|gif|webp|heic|heif|bmp|tiff?|svg|psd|raw|cr2|dng|zip|rar|7z|tar|gz|tgz|bz2|xz|iso)(?![\p{L}\p{N}])/iu],
  ['phone', /\+\(?\d[\d ().-]{6,16}\d(?!\d)|(?<![\w.,+-])\(?\d{3,5}\)?[ .-]\d{3,5}[ .-]\d{3,5}(?![\w-])|(?<![\w.,+-])\d{10,13}(?![\w.-])|(?<![\w.,-])\d{5}[ -]\d{5}(?![\w.-])/],
]);
/** Every pattern as [kind, RegExp]: exported so a test can run each on a 100,000-character text. */
export const PATTERNS = Object.freeze([...SHAPES, ...SCRUB_ONLY]);
const REMOVED = '[removed]';

const textOf = (value) => (typeof value === 'string' ? value : '');
const tidy = (text) => text.replace(/\s+/g, ' ').trim();
const everywhere = (list) => list.map(([, re]) => new RegExp(re.source, `${re.flags}g`));
const EVERYWHERE = everywhere(SHAPES);
const MODEL_ONLY = everywhere(SCRUB_ONLY);
// A text is cut to a few times its allowed length before any pattern runs: a huge answer cannot make a pattern slow.
// Invisible characters are removed first (invisible.js), so none can split a pattern or push a link out of the checked part.
const DETECT_MAX = 2000;
const DETECT_RAW = DETECT_MAX * 8;
const head = (text, max) => reveal(textOf(text).slice(0, max * 4 + 64));

/** 'markup' | 'link' | 'email' | 'path' | 'token' for the first kind of unsafe content in a text, else null. */
export function unsafeKind(text) {
  const t = reveal(textOf(text).slice(0, DETECT_RAW)).slice(0, DETECT_MAX);
  return SHAPES.find(([, re]) => re.test(t))?.[0] ?? null;
}

const replaceUnsafe = (text, replacement, patterns = EVERYWHERE) => patterns.reduce((out, re) => out.replace(re, replacement), text);

/** A text for a model: emails, links, paths, tokens, markup, media file names and phone numbers removed, invisible characters dropped, spaces tidied, capped. */
export function scrub(text, max) {
  return tidy(replaceUnsafe(replaceUnsafe(head(text, max), REMOVED), REMOVED, MODEL_ONLY)).slice(0, max);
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
