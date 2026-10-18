// What a source is known to say, and whether a line is in it word for word. A source's saved text
// is its evidence row (the title, the summary and the page text kept when it was read). Lines are
// compared as words — case, curly quotes and the punctuation at their edges aside — the same way a
// highlight is found on a captured page (src/media/page-text.js), so "copied word for word" means
// the same thing for a quote card, a storyboard line and a page highlight.
import { tokensOf } from '../media/page-text.js';
import { PAGE_TEXT_MAX } from './fetch.js';

/** The words a source is known to say: its saved title, summary and text ('' when none). */
export const sourceText = (ev) => (ev ? [ev.title, ev.summary, ev.excerpt].filter(Boolean).join('\n') : '');

// A page's text was cut at 6,000 characters until 18 Oct 2026 and at PAGE_TEXT_MAX since: a text of either length
// may go on past the cut.
const OLD_TEXT_MAX = 6000;

/**
 * How much of a source's page is saved: 'full' (its whole text), 'cut' (its text up to a cut, so a figure past it is
 * not known to be missing) or 'none' (no page text: only a title and summary, or no evidence at all).
 */
export function textState(ev) {
  const text = String(ev?.excerpt ?? '');
  return textStateOf(text.length, !text.trim());
}

/** textState from a saved text's length and whether it is blank (for a query that leaves the text out). */
export function textStateOf(length, blank) {
  if (blank) return 'none';
  return length === OLD_TEXT_MAX || length >= PAGE_TEXT_MAX ? 'cut' : 'full';
}

/** True when `line` is in `text` word for word. */
export function saysWordForWord(text, line) {
  const want = tokensOf(line);
  if (!want.length) return false;
  const have = tokensOf(text);
  for (let i = 0; i + want.length <= have.length; i += 1) {
    if (want.every((w, k) => have[i + k] === w)) return true;
  }
  return false;
}

export const QUOTE_MIN_WORDS = 3;
const QUESTION = /\?["”'’)\]]*$/;

/** The sentences of a text (each ends at . ! ? । or a line break). */
export const sentencesOf = (text) => String(text ?? '').split(/(?<=[.!?।]["”'’)\]]*)\s+|\n+/).map((s) => s.trim()).filter(Boolean);

/**
 * Whether `line` may stand on screen alone as a quote of `text`: { ok, reason }. Word for word, at
 * least three words, inside one sentence (never across a sentence end), a question still a question,
 * and with `minShare` most of its sentence — a fragment can turn "It is not true that the app leaks
 * data" into "the app leaks data".
 */
export function quoteFits(text, line, { minShare = 0 } = {}) {
  const words = tokensOf(line);
  if (words.length < QUOTE_MIN_WORDS) return { ok: false, reason: `a quote is at least ${QUOTE_MIN_WORDS} words` };
  const sentence = sentencesOf(text).find((s) => saysWordForWord(s, line));
  if (!sentence) return { ok: false, reason: saysWordForWord(text, line) ? 'it runs across two sentences of the source' : 'it is not in the source word for word' };
  if (QUESTION.test(sentence) && !QUESTION.test(String(line).trim())) return { ok: false, reason: 'the source asks it as a question: keep the "?"' };
  if (words.length / tokensOf(sentence).length < minShare) return { ok: false, reason: 'it is only a part of its sentence: quote more of it' };
  return { ok: true, reason: null };
}
