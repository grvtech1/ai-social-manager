// R5 P3a: characters nobody can see. They are removed BEFORE any pattern looks at a text: otherwise one placed inside
// "https", "C:" or "sk-" splits the pattern, the pattern misses, and tidying afterwards joins the pieces back together.
// No imports; pure.

// Control and format characters (zero-width, bidi, soft hyphen, BOM, the tag-character block), plus the invisible
// combining and filler characters that render as nothing (grapheme joiner, variation selectors, Hangul fillers),
// and the two Unicode line separators (turned into a line break below).
const HIDDEN = /[\p{Cc}\p{Cf}\u{34F}\u{115F}\u{1160}\u{3164}\u{FFA0}\u{FE00}-\u{FE0F}\u{E0100}-\u{E01EF}\u{2028}\u{2029}]/gu;
const LINE_BREAKS = new Set(['\n', '\r', '\u{85}', '\u{2028}', '\u{2029}']);
const BLANKS = new Set(['\t', '\v', '\f']);

const strip = (text) => text.replace(HIDDEN, (c) => (LINE_BREAKS.has(c) ? '\n' : BLANKS.has(c) ? ' ' : ''));

/**
 * The text as a person sees it, ready for patterns: invisible characters gone (a tab becomes a space, every kind of line
 * break one `\n`), then compatibility-normalised (full-width letters become ASCII), then stripped again in case the
 * normalisation made any.
 */
export const reveal = (text) => strip(strip(text).normalize('NFKC'));
