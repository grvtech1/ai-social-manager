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
// ZWJ and ZWNJ are how Indic scripts, Persian and emoji sequences are written, so a caption may keep one: only between two
// characters of one such script, or two emoji. Any other invisible character, and a joiner anywhere else, is refused.
// The same goes for the emoji selector (U+FE0E, U+FE0F): it is writing right after an emoji, and nothing anywhere else.
const JOINER_SCRIPTS = Object.freeze(['Devanagari', 'Bengali', 'Gurmukhi', 'Gujarati', 'Oriya', 'Tamil', 'Telugu', 'Kannada', 'Malayalam', 'Sinhala', 'Arabic']);
const JOINERS = Object.freeze([
  ...JOINER_SCRIPTS.map((s) => new RegExp(`(?<=\\p{Script_Extensions=${s}})[\\u{200C}\\u{200D}](?=\\p{Script_Extensions=${s}})`, 'gu')),
  /(?<=[\p{Extended_Pictographic}\u{FE0F}])\u{200D}(?=\p{Extended_Pictographic})/gu,
  /(?<=\p{Extended_Pictographic})[\u{FE0E}\u{FE0F}]/gu,
]);
const ELLIPSIS = /\u{2026}/gu; // plain writing that NFKC would turn into three dots
/** Every pattern as [kind, RegExp]: exported so a test can run each on a 100,000-character text. */
export const PATTERNS = Object.freeze([...SHAPES, ...SCRUB_ONLY, ...JOINERS.map((re) => ['joiner', re])]);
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

const ADDRESSES = everywhere(SHAPES.filter(([kind]) => kind !== 'markup'));

/** The text without its emails, links, paths and keys, tidied. Markup stays, so that the caller can refuse it. */
export function withoutAddresses(text) {
  return tidy(replaceUnsafe(reveal(textOf(text).slice(0, DETECT_RAW)), '', ADDRESSES));
}

const MAX_PLAIN_DEPTH = 8; // plain data only; anything deeper is dropped

/**
 * A copy of plain data (a diff, say) in which every string that holds markup, or is longer than a caption may be, has been
 * through plainText. Every other string stays as it is: the owner's own words, a link in them included, are not scrubbed away.
 */
export function plainStrings(value, depth = 0) {
  if (typeof value === 'string') return value.length > DETECT_MAX || unsafeKind(value) === 'markup' ? plainText(value, DETECT_MAX) : value;
  if (value === null || typeof value !== 'object') return value;
  if (depth >= MAX_PLAIN_DEPTH) return null;
  return Array.isArray(value) ? value.map((v) => plainStrings(v, depth + 1)) : Object.fromEntries(Object.entries(value).map(([k, v]) => [k, plainStrings(v, depth + 1)]));
}

/** A text for the screen: the same removed, without a marker, and no angle bracket left. */
export function plainText(text, max) {
  return tidy(replaceUnsafe(head(text, max), '').replace(/[<>]/g, '')).slice(0, max);
}

/**
 * May this text be burned into a video as a caption? Plain text only: nothing `unsafeKind` finds, no subtitle override
 * tag or escape (`{...}`, backslash), no angle bracket or bar, no invisible character (a ZWJ or ZWNJ between letters of one
 * Indic or Arabic script, or between emoji, is writing and stays), and not the removed marker. Nor may the text change when
 * its invisible characters are stripped (U+2028, U+3164, U+034F ...) or when it is NFKC-normalised (full-width letters,
 * ligatures, no-break spaces): what is burned in must be what was checked. The ellipsis is the one NFKC change that stays.
 */
export function isPlainCaption(text) {
  if (typeof text !== 'string' || unsafeKind(text) !== null) return false;
  const bare = JOINERS.reduce((out, re) => out.replace(re, ''), text).replace(ELLIPSIS, '');
  return !/[<>{}\\|]|\[removed\]|[\p{Cc}\p{Cf}]/u.test(bare) && reveal(bare) === bare;
}

export { changesAllCapitals, isSpellingOnly } from './text-spelling.js'; // D4, the spelling-only rule, lives in its own file
