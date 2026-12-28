// The lines of a recording made from its own words (P1C, recording first: there is no script, so his words make one).
// A sentence ends on a word ending in . ? ! (or a Devanagari danda), on a pause, or after so many words; a decimal like
// "4.5" is not an end (it does not end in a stop). Each sentence's text ends in . ? ! so the script's own splitter
// (lines.js) cuts the narration made from it into exactly these sentences again. A sentence said again right after
// (a retake or a false start) keeps only the later copy; the earlier one is left out of the lines, as choose.js leaves
// a false start out. Pure: words in, new objects out.
import { tokenSim, tokensOf } from './tokens.js';

export const SENTENCE_MAX_WORDS = 22;
export const SENTENCE_GAP_SECONDS = 0.7;
// A line of the script and a point's narration hold at most 400 characters (package-schema.js): a sentence stays under.
export const SENTENCE_MAX_CHARS = 300;
// A retake: the earlier sentence's words said again, in order, in the next one (this share of them, each this alike).
export const RETAKE_SHARE = 0.8;
const RETAKE_WORD = 0.8;
// A sentence this short is never taken for a retake ("Toh ye." before "Toh ye tool free hai.").
export const RETAKE_MIN_TOKENS = 3;
// ...and the next one starts this soon after (choose.js FALSE_START_WINDOW).
export const RETAKE_WINDOW_SECONDS = 8;

const ENDS = /[.?!।॥]$/;

// Control and hidden format characters (a direction override, a zero-width space): never in a script. The joiners
// (U+200C, U+200D) are kept: Indic scripts need them.
const HIDDEN = /(?![\u200C\u200D])[\p{Cc}\p{Cf}\u2028\u2029]/gu; // + the line and paragraph separators (not Cc or Cf)

/** Whether a text holds control or hidden format characters (the joiners aside). */
export const hasHiddenChars = (text) => new RegExp(HIDDEN.source, 'u').test(String(text ?? ''));

/** A word as plain text: spaces (tabs, line breaks) made one space, control and hidden format characters dropped. */
export const plainText = (text) => String(text ?? '').replace(/\s+/g, ' ').replace(HIDDEN, '').replace(/ {2,}/g, ' ').trim();

/** A sentence's text from its words: one space between, a closing stop the script splitter reads (. ? !). */
export function sentenceText(words, firstWord, lastWord) {
  const joined = words.slice(firstWord, lastWord + 1).map((w) => plainText(w.text)).filter(Boolean).join(' ');
  const stopped = joined.replace(/[।॥]+$/, '.');
  return /[.?!]$/.test(stopped) ? stopped : `${stopped.replace(/[,;:\s]+$/, '')}.`;
}

const sentenceOf = (words, firstWord, lastWord) => ({
  firstWord, lastWord, start: words[firstWord].start, end: words[lastWord].end, text: sentenceText(words, firstWord, lastWord),
  ...(words[firstWord].unheard ? { unheard: true } : {}),
});

/**
 * [{ firstWord, lastWord, start, end, text }] from words [{ text, start, end }] in time order. What nobody understood
 * (`unheard`, src/edit/unheard.js) is a sentence of its own.
 */
export function sentencesFromWords(words, { maxWords = SENTENCE_MAX_WORDS, gapSeconds = SENTENCE_GAP_SECONDS, maxChars = SENTENCE_MAX_CHARS } = {}) {
  const spans = [];
  let first = 0;
  let chars = 0;
  words.forEach((w, i) => {
    const next = words[i + 1];
    chars += plainText(w.text).length + 1;
    const full = next && chars + plainText(next.text).length + 1 > maxChars;
    const ends = !next || full || w.unheard || next.unheard || ENDS.test(plainText(w.text)) || next.start - w.end >= gapSeconds || i - first + 1 >= maxWords;
    if (!ends) return;
    spans.push([first, i]);
    first = i + 1;
    chars = 0;
  });
  return spans
    .filter(([a, b]) => tokensOf(words.slice(a, b + 1).map((w) => w.text).join(' ')).length > 0)
    .map(([a, b]) => sentenceOf(words, a, b));
}

const tokensIn = (words, s) => tokensOf(words.slice(s.firstWord, s.lastWord + 1).map((w) => w.text).join(' '));

/**
 * Whether `later` says `earlier` again from its start: `earlier` has RETAKE_MIN_TOKENS words or more, both open with
 * the same word, at least RETAKE_SHARE of its words come back in order, and they all fall in the opening stretch of
 * `later` (at most earlier's length x 1.5 + 1 words). "Ye kya hai?" before "Ye ek AI tool hai ki kya..." is a question
 * and its answer, not a retake.
 */
function saysAgain(earlier, later) {
  if (earlier.length < RETAKE_MIN_TOKENS || !later.length || tokenSim(earlier[0], later[0]) < RETAKE_WORD) return false;
  let from = 0;
  let found = 0;
  let last = -1;
  for (const tok of earlier) {
    const at = later.findIndex((t, k) => k >= from && tokenSim(tok, t) >= RETAKE_WORD);
    if (at < 0) continue;
    found += 1;
    from = at + 1;
    last = at;
  }
  return found / earlier.length >= RETAKE_SHARE && last + 1 <= earlier.length * 1.5 + 1;
}

/** The sentences without the ones said again right after (the later copy is kept). */
export function mergeRetakes(sentences, words) {
  const tokens = sentences.map((s) => tokensIn(words, s));
  return sentences.filter((s, k) => {
    const next = sentences[k + 1];
    if (!next || next.start - s.end >= RETAKE_WINDOW_SECONDS) return true;
    return !saysAgain(tokens[k], tokens[k + 1]);
  }).map((s) => ({ ...s }));
}
