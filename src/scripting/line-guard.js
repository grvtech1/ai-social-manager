// What an AI's new words for one line changed that must not change in silence: a figure, its unit or period, a "nahi", a name. Said
// first on that answer (compare-scene.js). It compares words, not meaning: "look at this", never "this is wrong". Pure; the
// readers are the app's own: numbers as he says or writes them (edit/spoken-numbers.js), units (research/figures.js),
// "nahi" / "mat" / "bina" (edit/meaning.js), names (claim-match.js) and the names it knows (hook-answer.js, fit-words.js).
import { figuresIn, sameFigure } from '../research/figures.js';
import { BIG_LAB } from '../research/fit-words.js';
import { KNOWN_NAMES } from '../content/hook-answer.js';
import { isNot } from '../edit/meaning.js';
import { numbersIn } from '../edit/spoken-numbers.js';
import { tokensOf } from '../edit/tokens.js';
import { namesIn } from './claim-match.js';

// Everyday words ("kar do" = do it, "ek" = a): numbers only before a unit ("do ghante").
const LONE = { ek: 1, one: 1, do: 2 }; // hinglish-ok: number words read in scripts, not UI text
const NO_NAMES = new Set(['ai', 'ok']);
// Words that are a figure without a number: what a price or a limit is counted by, and a part or a multiple.
const groupOf = (groups) => new Map(Object.entries(groups).flatMap(([group, words]) => words.split(' ').map((w) => [w, group])));
const PERIODS = groupOf({ day: 'din roz rozana day days daily', week: 'hafta hafte week weeks weekly', month: 'mahina mahine maheena maheene month months monthly', year: 'saal sal salana year years yearly' }); // hinglish-ok: words read in scripts, not UI text
const SHARES = groupOf({ half: 'aadha aadhi aadhe half', double: 'dugna dugni dugne doguna double', triple: 'tiguna tigna triple' }); // hinglish-ok: words read in scripts, not UI text
// Who did it, when a line opens with it: "Figma ne ..." names someone, "Aap ne ..." does not. // hinglish-ok: words read in scripts, not UI text
const DOER = /^[^\p{L}\p{N}]*([A-Z][A-Za-z0-9]+)\s+ne\b/u;
const NO_DOERS = new Set('aap main hum tum us is kis jis sab kisi unhon inhon log logon kuch'.split(' ')); // hinglish-ok: words read in scripts, not UI text
const JOINED = /^(\d+(?:\.\d+)?)(gb|tb|mb|kb|mp|mah|hz|ghz|mhz|fps|mm|cm|km|kg|ml|px|hrs?|mins?|secs?|ms|g|p)$/; // "8GB" is one word: a number and its unit
const ENDS = /[,.;:!?]$/; // a number does not run on over it
const SIGN_BEFORE = /^(?:rs\.?|[₹$€£])$/i;
const bare = (words) => words.replace(/^[^\p{L}\p{M}\p{N}₹$€£]+|[^\p{L}\p{M}\p{N}%]+$/gu, '');
const squash = (text) => text.toLowerCase().replace(/[^a-z0-9]/g, '');

/** A line as written (raw words) and as tokens with a place each. */
function readLine(text) {
  const raw = String(text ?? '').match(/\S+/g) ?? [];
  let at = 0;
  const words = raw.flatMap((w, i) => {
    at += i > 0 && ENDS.test(raw[i - 1]) ? 1 : 0.1;
    return tokensOf(w).flatMap((t) => t.match(JOINED)?.slice(1) ?? [t]).map((t) => ({ t, s: at, e: at, i }));
  });
  return { raw, words };
}

/** One number of the line with its unit: { value, unit, text, to } (text as the line writes it, with its unit word; to = its last raw word). */
function figureAt(raw, { value, from, to }) {
  const own = raw.slice(from, to + 1).join(' ');
  const sign = own.match(/[₹$€£]/)?.[0] ?? '';
  const end = own.includes('%') ? '%' : /\dx\b/i.test(own) ? 'x' : '';
  const before = SIGN_BEFORE.test(raw[from - 1] ?? '') ? raw[from - 1] : '';
  const joined = own.match(/\d(?!x\b)([a-z]{1,8})[^\p{L}\p{N}]*$/iu)?.[1] ?? ''; // "8GB"
  const next = joined || (ENDS.test(raw[to] ?? '') ? '' : raw[to + 1] ?? '');
  const read = figuresIn(`${before}${sign}${value}${end} ${next}`)[0];
  const byWord = !joined && !before && !sign && !end && !!read?.unit;
  return { value, unit: read?.unit ?? '', text: bare(`${before}${before.length > 1 ? ' ' : ''}${own}${byWord ? ` ${next}` : ''}`), to: byWord ? to + 1 : to };
}

function figuresOf({ raw, words }) {
  const said = numbersIn(words).map((n) => ({ value: n.value, from: words[n.i0].i, to: words[n.i1].i }));
  const lone = words.filter((w) => Object.hasOwn(LONE, w.t) && !said.some((n) => n.from <= w.i && w.i <= n.to)).map((w) => ({ value: LONE[w.t], from: w.i, to: w.i }));
  return [...said, ...lone].sort((a, b) => a.from - b.from).map((n) => ({ ...figureAt(raw, n), from: n.from, lone: lone.includes(n) }))
    .filter((f) => f.unit || !(f.lone || f.value === 1)); // "1 tip" and "ek tip" count nothing worth a word
}

const goneOne = (text) => `“${text}” is in your line, but not in these words.`;
const newOne = (text) => `“${text}” is not in your line: these words add it.`;

function say(gone, added) {
  if (gone.length === added.length) return gone.map((f, i) => `Your line says “${f.text}”. These words say “${added[i].text}”.`);
  return [...gone.map((f) => goneOne(f.text)), ...added.map((f) => newOne(f.text))];
}

function figureChanges(mine, theirs) {
  const without = (own, other) => own.filter((f) => !other.some((g) => sameFigure(f, g)));
  return say(without(mine, theirs), without(theirs, mine));
}

/** The words of one kind (PERIODS, SHARES) in a line: [{ group, text, inFigure }]. inFigure: it is the unit of a number ("30 din"), which figureChanges reads. */ // hinglish-ok: example words
function kindOf({ raw, words }, kind, figures) {
  return words.filter((w) => kind.has(w.t)).map((w) => ({ group: kind.get(w.t), text: bare(raw[w.i]), inFigure: figures.some((f) => f.from <= w.i && w.i <= f.to) }));
}

/** "per month" that became "per year", "half" that became "double". A period that is only gone or only new counts beside a figure: "500" is not "500 per month". */
function wordChanges(a, b, mine, theirs) {
  const without = (own, other) => own.filter((f, k) => !f.inFigure && !other.some((g) => g.group === f.group) && own.findIndex((g) => g.group === f.group) === k);
  const change = (kind, always) => {
    const [own, other] = [kindOf(a, kind, mine), kindOf(b, kind, theirs)];
    const [gone, added] = [without(own, other), without(other, own)];
    return always || (gone.length && added.length) || mine.length || theirs.length ? say(gone, added) : [];
  };
  return [...change(PERIODS, false), ...change(SHARES, true)];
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

/**
 * The names of a line, as it writes them: a capital inside a sentence, a word the video writes so elsewhere, a name the app knows, or who did it. Every
 * line starts with a capital, so its first word alone proves nothing.
 */
function namesOf(text, script) {
  const sure = new Set(namesIn(`${script}\n${text}`).filter((n) => n.strong).map((n) => n.name));
  const doer = text.match(DOER)?.[1].toLowerCase();
  const isName = (n) => !NO_NAMES.has(n) && (sure.has(n) || KNOWN_NAMES.has(n) || BIG_LAB.test(n) || (n === doer && !NO_DOERS.has(n)));
  const names = [...new Set(namesIn(text).map((n) => n.name))].filter(isName);
  const small = new Set(text.match(/\b[a-z]{1,3}[A-Z][A-Za-z0-9]*\b/g)); // "iPhone"
  return [...names.map((n) => text.match(new RegExp(`\\b${n}\\b`, 'i'))[0]), ...small];
}

function nameChanges(before, after, script) {
  const without = (own, other) => namesOf(own, script).filter((n) => !squash(other).includes(squash(n)));
  return [...without(before, after).map((n) => `The name ${goneOne(n)}`), ...without(after, before).map((n) => `The name ${newOne(n)}`)];
}

/**
 * What the new words of a line changed in figures, units, "not" and names: sentences to show him, [] when nothing did.
 * script: what the video says elsewhere (its lines, hooks and claims), so that a name is known also where it starts this line.
 */
export function lineChanges(before, after, script = '') {
  const [mine, theirs] = [String(before ?? ''), String(after ?? '')];
  const [a, b] = [readLine(mine), readLine(theirs)];
  const [own, other] = [figuresOf(a), figuresOf(b)];
  return [...new Set([...figureChanges(own, other), ...wordChanges(a, b, own, other), ...notChanges(a, b), ...nameChanges(mine, theirs, script)])];
}
