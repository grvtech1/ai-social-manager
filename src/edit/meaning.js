// Words that turn what a sentence means: a "nahi" / "not", a number, a price. The chooser matches a telling to its script
// line by how many words are there, so one such word more or less looks like a small slip. Here they are told apart: which
// added words change the meaning (never cut in silence), which are a slip he put right himself ("900 nahi 500" for the
// script's 500), and which of the script's own he did not say. Pure: tokens in, a list out.
import { negatedIn, spokenFigures } from '../scripting/claim-match.js';
import { numberOf, tokenSim } from './tokens.js';

// Heard as tokens (no apostrophes) and Hindi words the claim reader has no use for.
const NEGATIONS = new Set(['mat', 'bina', 'dont', 'doesnt', 'didnt', 'isnt', 'arent', 'wasnt', 'werent', 'wont', 'cant', 'couldnt', 'shouldnt', 'hasnt', 'havent']); // hinglish-ok: negation words he says, not UI text
const NOT_MISHEARD = /^n[aei]/; // how the recogniser also writes it (nai, nehi)
const AFTER_SECONDS = 3; // a correction follows its line this soon...
const AFTER_WORDS = 8; // ...and is this short
const TAIL_WORDS = 5; // the matcher stops before this many added words in a row...
const TAIL_GAP = 1.2; // ...said on in one breath (s between two words)
const SAME_WORD = 0.85;
const EDGE_WORDS = 3; // heard words looked at outside a telling for a script word missing at its edge

export const isNegation = (t) => NEGATIONS.has(t) || negatedIn(t);
const figuresOf = (text) => spokenFigures(text, { english: true }).flatMap((f) => f.values);
const isNumber = (t) => numberOf(t) !== null || figuresOf(t).length > 0;
export const turnsMeaning = (t) => isNegation(t) || isNumber(t);

/** The numbers in a run of words, as values: "paanch sau" is 500, "5" "000" (one heard "5,000") is 5000. */
function valuesOf(words) {
  const texts = [];
  words.forEach((w, k) => {
    const last = texts.length - 1;
    const oneWord = k > 0 && w.s !== undefined && w.s === words[k - 1].s && w.e === words[k - 1].e;
    if (oneWord && /^\d+$/.test(w.t) && /^\d+$/.test(texts[last] ?? '')) texts[last] += w.t;
    else texts.push(w.t);
  });
  const whole = spokenFigures(texts.join(' '), { english: true });
  // A word inside a longer number ("paanch" in "paanch sau") is not a number of its own.
  const rest = whole.reduce((s, f) => s.replace(f.text, ' '), texts.join(' ')).split(' ').filter(Boolean);
  return new Set([...whole.flatMap((f) => f.values), ...rest.map(numberOf).filter((v) => v !== null)]);
}

/** The script line's numbers, from its own text ("5,000" is one number there). */
const scriptValues = (line) => new Set([
  ...[...String(line.text ?? '').matchAll(/\d[\d,]*(?:\.\d+)?/g)].map((m) => Number(m[0].replace(/,/g, ''))),
  ...valuesOf(line.tokens.map((t) => ({ t }))),
]);

const runsOf = (ix) => ix.reduce((runs, i) => {
  const last = runs[runs.length - 1];
  return last && i === last[last.length - 1] + 1 ? [...runs.slice(0, -1), [...last, i]] : [...runs, [i]];
}, []);

/**
 * A telling the matcher ended early because of the words he added before the line's last word ("free bilkul bhi nahi | hai"):
 * run on to that last word when the added words turn the meaning, else the telling as it is.
 */
export function toLastWord(t, line, words) {
  const last = line.tokens.length - 1;
  if (!t.pairs.length || t.pairs.at(-1)[0] === last) return t;
  const added = [];
  for (let i = t.i1 + 1; i < words.length && added.length <= TAIL_WORDS; i += 1) {
    if (words[i - 1].stop || words[i].s - words[i - 1].e > TAIL_GAP) return t;
    const sim = tokenSim(line.tokens[last], words[i].t);
    if (sim >= SAME_WORD && added.some((w) => turnsMeaning(words[w].t))) {
      return { ...t, i1: i, end: words[i].e, coverage: Math.min(1, t.coverage + sim / line.tokens.length), pairs: [...t.pairs, [last, i]], inserted: [...t.inserted, ...added] };
    }
    added.push(i);
  }
  return t;
}

/** The heard words where a script word should be: between the matched words either side, or just outside the telling at its edges. */
function placeOf(l, pairs, t, words) {
  const before = pairs.filter(([k]) => k < l).at(-1);
  const after = pairs.find(([k]) => k > l);
  return words.slice(before ? before[1] + 1 : Math.max(0, t.i0 - EDGE_WORDS), after ? after[1] : t.i1 + 1 + EDGE_WORDS).map((w) => w.t);
}

/** Added words that change what the line says, as runs of word indices (each from its first such word to its last). */
export function turningRuns(t, line, words) {
  if (!t.pairs.length) return [];
  const own = scriptValues(line);
  // A pair of words that only sound alike ("yahi" in the script, "nahi" heard) is not the same word here.
  const sound = t.pairs.filter(([l, w]) => isNegation(line.tokens[l]) === isNegation(words[w].t));
  const paired = new Set(sound.map(([, w]) => w));
  const saidLine = new Set(sound.map(([l]) => l));
  const all = valuesOf(words.slice(t.i0, t.i1 + 1));
  const ownSaid = line.tokens.every((tok, l) => saidLine.has(l) || !isNumber(tok) || all.has(numberOf(tok)));
  // The script's own "nahi" said with another word for it ("mat"): the same meaning.
  const otherNot = (i) => line.tokens.some((tok, l) => isNegation(tok) && !saidLine.has(l) && Math.abs(i - (sound.filter(([k]) => k < l).at(-1)?.[1] ?? t.i0 - 1)) <= EDGE_WORDS);
  const extra = Array.from({ length: t.i1 - t.i0 + 1 }, (_, k) => t.i0 + k).filter((w) => !paired.has(w));
  return runsOf(extra).flatMap((run) => {
    const turning = run.filter((i) => turnsMeaning(words[i].t) && !(isNegation(words[i].t) && otherNot(i)));
    if (!turning.length) return [];
    // Said twice, or a restart: the same words stand matched right beside the run.
    const beside = new Set(sound.map(([, w]) => w).filter((w) => w >= run[0] - run.length - 1 && w <= run[run.length - 1] + run.length + 1).map((w) => words[w].t));
    if (turning.every((i) => beside.has(words[i].t))) return [];
    const nots = turning.filter((i) => isNegation(words[i].t));
    const values = valuesOf(run.map((i) => words[i]));
    if (!nots.length && [...values].every((v) => own.has(v))) return []; // the script's number, said another way
    const numbers = turning.filter((i) => !isNegation(words[i].t));
    // Put right by himself: the wrong number first, the script's own number after it (beside the run, or its last word).
    if (ownSaid && numbers.length && !(nots.length && nots[0] < numbers[0])) {
      const next = run[run.length - 1] + 1;
      if (paired.has(next) && isNumber(words[next].t)) return [];
      if (own.has(numberOf(words[run[run.length - 1]].t))) return [];
    }
    return [turning.length === 1 && !nots.length ? turning : run];
  });
}

/** The script's own "nahi" or number that he did not say, or null. A word heard as something unclear in its place is not named. */
function missingWord(t, line, words) {
  const heard = new Map(t.pairs.map(([l, w]) => [l, w]));
  const values = valuesOf(words.slice(t.i0, t.i1 + 1));
  const between = (l) => placeOf(l, t.pairs, t, words);
  const missing = line.tokens.find((tok, l) => {
    if (heard.has(l) && isNegation(words[heard.get(l)].t) === isNegation(tok)) return false;
    if (isNegation(tok)) return !between(l).some((w) => NOT_MISHEARD.test(w) || isNegation(w));
    const value = numberOf(tok);
    return value !== null && !values.has(value) && !between(l).length && !figuresOf(line.tokens.join(' ')).some((v) => values.has(v));
  });
  return missing ?? null;
}

const spoken = (run, words) => run.map((i) => words[i].t).join(' ');

/** What a telling changes in the line's meaning: { kind: 'added' | 'missing', text }, or null. */
export function changeIn(t, line, words) {
  if (!t.pairs.length || t.reordered) return null;
  const [run] = turningRuns(t, line, words);
  if (run) return { kind: 'added', text: spoken(run, words) };
  const missing = missingWord(t, line, words);
  return missing === null ? null : { kind: 'missing', text: missing };
}

/** A correction said right after a kept line ("...500 rupaye hai, nahi 900"), which the cut leaves out: { kind: 'after', text }, or null. */
export function changeAfter(t, line, words, taken, fillers) {
  const run = [];
  for (let i = t.i1 + 1; i < words.length && run.length < AFTER_WORDS && !taken.has(i) && words[i].s - t.end <= AFTER_SECONDS; i += 1) run.push(i);
  const own = scriptValues(line);
  const changed = [...valuesOf(run.map((i) => words[i]))].some((v) => !own.has(v));
  const nots = run.some((i) => isNegation(words[i].t));
  const content = run.some((i) => !isNegation(words[i].t) && !fillers.has(words[i].t));
  return nots && changed && content ? { kind: 'after', text: spoken(run, words) } : null;
}
