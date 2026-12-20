// The two checks of a cover (P09 D4), each answering in the plain words the screen shows. They advise; they never approve:
//   eyes   - an injected detector (the app's own eye check, or a fake in tests) says how open his eyes are. No detector, a failing
//            one, no face or a broken answer is "not_checked", never a pass.
//   number - the figure on the cover line must be the verified claim's figure (claimSupported), drawn big enough and not cut off.
import { claimSupported } from '../content/hook-answer.js';
import { numbersIn } from '../research/figures.js';
import { W } from './slides.js';
import { SAFE, fitWords, parseLine } from './thumbnail.js';

/** eyes_open at or above this is open (scripts/creator/look/eyes_check.py measures the same number). */
export const EYES_OPEN_MIN = 0.30;
/** The smallest size (px on the 1080 wide cover, about 33 px on a 360 px wide phone) the words may be drawn at; thumbnail.js steps down to 88. */
export const NUMBER_MIN_SIZE = 100;

const NOT_CHECKED = Object.freeze({ state: 'not_checked', eyesOpen: null, text: 'Eyes not checked yet. You decide.' });
const stars = (text) => String(text ?? '').replace(/\*/g, '').replace(/\s+/g, ' ').trim();

/** { state: 'open' | 'closed' | 'not_checked', eyesOpen, text } for the cover picture `file`. `detector(file)` -> { faces, eyes_open } | { error }. */
export async function eyesCheck(file, { detector = null } = {}) {
  if (typeof detector !== 'function') return NOT_CHECKED;
  let found;
  try {
    found = await detector(file);
  } catch (err) {
    return Object.freeze({ ...NOT_CHECKED, why: String(err?.message ?? err).slice(0, 200) });
  }
  if (!found || found.error || !found.faces || found.eyes_open == null || !Number.isFinite(Number(found.eyes_open))) return NOT_CHECKED;
  const eyesOpen = Number(found.eyes_open);
  return eyesOpen >= EYES_OPEN_MIN
    ? Object.freeze({ state: 'open', eyesOpen, text: 'Eyes checked: open.' })
    : Object.freeze({ state: 'closed', eyesOpen, text: 'Eyes checked: closed. You decide.' });
}

const result = (state, figure, text) => Object.freeze({ state, figure, text });

/**
 * { state, figure, text }: state 'none' (no figure on the cover line), 'not_checked' (no verified claim to compare), 'refused' (the
 * cover says another number than the video), 'cut_off', 'too_small', or 'ok'. `claim` = the verified claim's text.
 */
export function numberCheck({ line, claim = null, lang = 'hi' }) {
  const text = stars(line);
  const figures = numbersIn(text);
  if (!figures.length) return result('none', null, null);
  const key = figures[0].text;
  if (!stars(claim)) return result('not_checked', key, 'Number not checked yet. You decide.');
  const said = new Set(numbersIn(stars(claim)).map((n) => n.digits));
  // A line of only a figure has no words to match: its digits must be the claim's.
  const backed = /\p{L}/u.test(text) ? claimSupported(text, [stars(claim)], lang) : figures.every((n) => said.has(n.digits));
  if (!backed) {
    const wrong = figures.find((n) => !said.has(n.digits)) ?? figures[0];
    const video = numbersIn(stars(claim))[0]?.text ?? 'no number';
    return result('refused', wrong.text, `Number checked: the cover says ${wrong.text}, the video says ${video}. Change the cover line.`);
  }
  const fit = fitWords(parseLine(line), W - 2 * SAFE.side);
  if (fit.overflow) return result('cut_off', key, `Number checked: ${key} is cut off. Make the line shorter.`);
  if (fit.size < NUMBER_MIN_SIZE) return result('too_small', key, `Number checked: ${key} is too small to read. Make it bigger.`);
  return result('ok', key, `Number checked: ${key} is readable.`);
}
