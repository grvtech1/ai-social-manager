// What an AI's new words for one line changed that must not change in silence: a figure or its unit, a "nahi", a name. Said
// first on that answer (compare-scene.js). It compares words, not meaning: "look at this", never "this is wrong". Pure; the
// readers are the app's own: numbers as he says or writes them (edit/spoken-numbers.js), units (research/figures.js),
// "nahi" / "mat" / "bina" (edit/meaning.js) and names (claim-match.js).
import { figuresIn, sameFigure } from '../research/figures.js';
import { isNot } from '../edit/meaning.js';
import { numbersIn } from '../edit/spoken-numbers.js';
import { tokensOf } from '../edit/tokens.js';
import { namesIn } from './claim-match.js';

// Everyday words ("kar do" = do it, "ek" = a): numbers only before a unit ("do ghante").
const LONE = { ek: 1, one: 1, do: 2 }; // hinglish-ok: number words read in scripts, not UI text
const NO_NAMES = new Set(['ai', 'ok']);
const ENDS = /[,.;:!?]$/; // a number does not run on over it
const SIGN_BEFORE = /^(?:rs\.?|[₹$€£])$/i;
const bare = (words) => words.replace(/^[^\p{L}\p{N}₹$€£]+|[^\p{L}\p{N}%]+$/gu, '');
const squash = (text) => text.toLowerCase().replace(/[^a-z0-9]/g, '');

/** A line as written (raw words) and as tokens with a place each. */
function readLine(text) {
  const raw = String(text ?? '').match(/\S+/g) ?? [];
  let at = 0;
  const words = raw.flatMap((w, i) => {
    at += i > 0 && ENDS.test(raw[i - 1]) ? 1 : 0.1;
    return tokensOf(w).map((t) => ({ t, s: at, e: at, i }));
  });
  return { raw, words };
}

/** One number of the line with its unit: { value, unit, text } (text as the line writes it, with its unit word). */
function figureAt(raw, { value, from, to }) {
  const own = raw.slice(from, to + 1).join(' ');
  const sign = own.match(/[₹$€£]/)?.[0] ?? '';
  const end = own.includes('%') ? '%' : /\dx\b/i.test(own) ? 'x' : '';
  const before = SIGN_BEFORE.test(raw[from - 1] ?? '') ? raw[from - 1] : '';
  const next = ENDS.test(raw[to] ?? '') ? '' : raw[to + 1] ?? '';
  const read = figuresIn(`${before}${sign}${value}${end} ${next}`)[0];
  const byWord = !before && !sign && !end && !!read?.unit;
  return { value, unit: read?.unit ?? '', text: bare(`${before}${before.length > 1 ? ' ' : ''}${own}${byWord ? ` ${next}` : ''}`) };
}

function figuresOf({ raw, words }) {
  const said = numbersIn(words).map((n) => ({ value: n.value, from: words[n.i0].i, to: words[n.i1].i }));
  const lone = words.filter((w) => Object.hasOwn(LONE, w.t) && !said.some((n) => n.from <= w.i && w.i <= n.to)).map((w) => ({ value: LONE[w.t], from: w.i, to: w.i }));
  return [...said, ...lone].sort((a, b) => a.from - b.from).map((n) => ({ ...figureAt(raw, n), lone: lone.includes(n) }))
    .filter((f) => f.unit || !(f.lone || f.value === 1)); // "1 tip" and "ek tip" count nothing worth a word
}

function figureChanges(before, after) {
  const [mine, theirs] = [figuresOf(before), figuresOf(after)];
  const without = (own, other) => own.filter((f) => !other.some((g) => sameFigure(f, g)));
  const [gone, added] = [without(mine, theirs), without(theirs, mine)];
  if (gone.length === added.length) return gone.map((f, i) => `Your line says “${f.text}”. These words say “${added[i].text}”.`);
  return [...gone.map((f) => `“${f.text}” is in your line, but not in these words.`), ...added.map((f) => `“${f.text}” is not in your line: these words add it.`)];
}

function notChanges(before, after) {
  const notsOf = ({ raw, words }) => words.filter((_, k) => isNot(words, k)).map((w) => bare(raw[w.i]));
  const [mine, theirs] = [notsOf(before), notsOf(after)];
  const mean = 'check that they still mean the same.';
  if (mine.length === theirs.length) return [];
  if (!theirs.length) return [`Your line says “${mine[0]}”. These words do not: ${mean}`];
  if (!mine.length) return [`These words say “${theirs[0]}”. Your line does not: ${mean}`];
  return [`Your line has ${mine.length} ${mine.length === 1 ? 'word' : 'words'} like “${mine[0]}”, these words have ${theirs.length}: ${mean}`];
}

/** The names of a line, as it writes them: a capital inside a sentence, or a word the script writes so elsewhere. */
function namesOf(text, script) {
  const sure = new Set(namesIn(`${script}\n${text}`).filter((n) => n.strong).map((n) => n.name));
  const names = [...new Set(namesIn(text).map((n) => n.name))].filter((n) => sure.has(n) && !NO_NAMES.has(n));
  return names.map((n) => text.match(new RegExp(`\\b${n}\\b`, 'i'))[0]);
}

function nameChanges(before, after, script) {
  const without = (own, other) => namesOf(own, script).filter((n) => !squash(other).includes(squash(n)));
  return [...without(before, after).map((n) => `The name “${n}” is in your line, but not in these words.`), ...without(after, before).map((n) => `The name “${n}” is not in your line: these words add it.`)];
}

/**
 * What the new words of a line changed in figures, units, "not" and names: sentences to show him, [] when nothing did.
 * script: all the lines of the script, so that a name is known also where it starts this line.
 */
export function lineChanges(before, after, script = '') {
  const [mine, theirs] = [String(before ?? ''), String(after ?? '')];
  const [a, b] = [readLine(mine), readLine(theirs)];
  return [...new Set([...figureChanges(a, b), ...notChanges(a, b), ...nameChanges(mine, theirs, script)])];
}
