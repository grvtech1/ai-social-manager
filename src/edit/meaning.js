// Words that turn what a sentence means: a "nahi" / "not", a number, its unit. The chooser matches a telling to its script
// line by how many words are there, so one such word more or less looks like a small slip. Here they are told apart: which
// of his words change the line (never cut in silence), which are a slip he put right himself ("900 nahi 500" for the
// script's 500), which of the script's own he did not say, and what he said right beside the line that the cut leaves out.
// Pure: tokens in, a list out. The numbers are read by spoken-numbers.js.
import { negatedIn } from '../scripting/claim-match.js';
import { numbersIn } from './spoken-numbers.js';
import { once, tokenSim, tokensOf } from './tokens.js';

// Heard as tokens (no apostrophes), and Hindi words the claim reader has no use for.
const NEGATIONS = new Set(['mat', 'bina', 'dont', 'doesnt', 'didnt', 'isnt', 'arent', 'wasnt', 'werent', 'wont', 'cant', 'couldnt', 'shouldnt', 'hasnt', 'havent']); // hinglish-ok: negation words he says, not UI text
const SHARES = new Set(['aadha', 'adha', 'aadhe', 'half', 'dugna', 'duguna', 'dugne', 'doguna', 'tiguna']); // hinglish-ok: half, twice, three times, as he says them
const UNITS = Object.entries({ rupee: 'rupye rupaye rupay rupee rupees rupaiya rs inr', dollar: 'dollar dollars dolar usd', euro: 'euro euros', percent: 'percent pratishat', day: 'din day days', week: 'hafte hafta week weeks', month: 'mahine maheene mahina month months', year: 'saal year years varsh', hour: 'ghante ghanta hour hours', minute: 'minute minutes minat', second: 'second seconds sekand', times: 'baar bar times dafa', kb: 'kb', mb: 'mb', gb: 'gb', tb: 'tb' }); // hinglish-ok: units he says, not UI text
const UNIT_OF = new Map(UNITS.flatMap(([unit, words]) => words.split(' ').map((w) => [w, unit])));
const PUT_RIGHT = new Set(['sorry', 'matlab', 'actually', 'balki']); // hinglish-ok: words he puts a slip right with
const NOISE = new Set(['yaar', 'phir', 'fir', 'se', 'again', 'galat', 'ho', 'gaya', 'gayi', 'ruko', 'arre', 'are', 'bhai', 'theek', 'thik', 'cut', 'take', 'once', 'more', 'ek', 'baar', 'bar']); // hinglish-ok: what he says between two takes
const THAT = new Set(['ki', 'that']);
const VERB = /(?:na|ne|re|ren|rein|o)$/; // how the thing to do, or not to do, ends
const COUNTED = /^(?:number|no|point|step|tip|part|rule|reason|galti|tarika|baat|cheez|pehl[aie]|dusr[aie]|doosr[aie]|teesr[aie]|tisr[aie]|aakhri|first|second|third|last)$/; // hinglish-ok: what he counts his points with
const THINK = /^(?:soch|samajh|samjh|bol|keh|kah|maan|man)/; // hinglish-ok: "do not think", "do not say"
const STRONG = new Set(['kabhi', 'bilkul', 'never']); // hinglish-ok: "never", "not at all"
const PROHIBITS = new Set(['mat', 'dont']); // hinglish-ok: "do not"
const NOT_MISHEARD = /^n[aei]/; // how the recogniser also writes it (nai, nehi)
const EDGE_WORDS = 3; // heard words looked at outside a telling for a script word missing at its edge
const TAIL_WORDS = 5; // the matcher stops before this many added words in a row...
const BREATH = 0.8; // s: words closer than this are said in one breath
const PAUSE = 2; // s: he may stop this long between a denial and its "ki"
const LONE = 0.5; // s: a negation alone this soon after the line belongs to it
const BESIDE_WORDS = 8;
const NEAR_WORDS = 4;
const NUMBER_WORDS = 6; // a number has at most this many words more
const SAME_WORD = 0.85;

// (the claim reader runs many patterns for one word: each different word is read once)
const negated = once(negatedIn);

/** Is words[i] a negation here? "na" only before the thing not to do ("na batana", "na kare"), never as the tag in "hai na". */
export function isNot(words, i) {
  const t = words[i].t;
  if (t !== 'na') return NEGATIONS.has(t) || negated(t); // hinglish-ok: negation word he says
  return VERB.test(words[i + 1]?.t ?? '') && !/^(?:toh?|ko|jo|so|no)$/.test(words[i + 1].t) && !/^(?:hai|ho|tha|thi|the)$/.test(words[i - 1]?.t ?? ''); // hinglish-ok: words the tag follows
}
const range = (from, to) => Array.from({ length: Math.max(0, to - from + 1) }, (_, k) => from + k);
const spoken = (words, i0, i1) => words.slice(i0, i1 + 1).map((w) => w.t).join(' ');

/** The script line as words with a place each, so "5,000" is one number (its tokens share a time). */
function scriptWords(line) {
  const own = String(line.text ?? '').split(/\s+/).flatMap((w, i) => tokensOf(w).map((t) => ({ t, s: i / 10, e: i / 10 })));
  return own.length === line.tokens.length && own.every((w, i) => w.t === line.tokens[i]) ? own : line.tokens.map((t, i) => ({ t, s: i / 10, e: i / 10 }));
}

/** The heard words where a script word should be: between the matched words either side, or just outside the telling at its edges. */
function placeOf(l, pairs, t, words) {
  if (t.reordered) return words.slice(Math.max(0, t.i0 - EDGE_WORDS), t.i1 + 1 + EDGE_WORDS);
  const before = pairs.filter(([k]) => k < l).at(-1);
  const after = pairs.find(([k]) => k > l);
  return words.slice(before ? before[1] + 1 : Math.max(0, t.i0 - EDGE_WORDS), after ? after[1] : t.i1 + 1 + EDGE_WORDS);
}

const sameNumber = (a, b) => a.value === b.value || (b.run && a.digits !== null && a.digits === b.run.digits);
const unitAfter = (words, n) => UNIT_OF.get(words[n.i1 + 1]?.t);

/** His numbers against the script's: { extra (said, not the script's), lost (the script's, not said), turned (the script's in another order or unit) }. */
function numbersOf(t, script, words) {
  const own = numbersIn(script);
  const said = numbersIn(words, t.i0, t.i1);
  const free = [...own];
  const matched = said.map((n) => {
    const k = free.findIndex((o) => sameNumber(o, n));
    if (k < 0) return own.find((o) => sameNumber(o, n)) ?? null; // the script's number said again
    return free.splice(k, 1)[0];
  });
  const order = matched.filter(Boolean).map((o) => own.indexOf(o));
  const turned = said.filter((n, k) => matched[k] && ((unitAfter(words, n) && unitAfter(script, matched[k]) && unitAfter(words, n) !== unitAfter(script, matched[k]))));
  const swapped = !t.reordered && !turned.length && !free.length && order.some((o, k) => k > 0 && o < order[k - 1]) ? said.filter((_, k) => matched[k]) : [];
  return { said, matched, extra: said.filter((_, k) => !matched[k]), lost: free, turned, swapped };
}

/** An added number he put right at once: the script's own number follows it, only a "nahi" or "sorry" between them. */
function putRight(n, numbers, words) {
  const next = numbers.said.findIndex((x) => x.i0 > n.i1);
  if (next < 0 || !numbers.matched[next] || numbers.said[next].i0 - n.i1 > 4) return false;
  return range(n.i1 + 1, numbers.said[next].i0 - 1).every((i) => isNot(words, i) || PUT_RIGHT.has(words[i].t) || UNIT_OF.has(words[i].t));
}

/**
 * What a telling changes in the line: { spans: [[i0, i1]] of his words that turn it (never to be cut), missing: the
 * script's own word he did not say, or null }.
 */
function changesOf(t, line, words) {
  if (!t.pairs.length) return { spans: [], missing: null };
  const script = scriptWords(line);
  const lineNot = (l) => isNot(script, l);
  // Two words that only sound alike ("yahi" in the script, "nahi" heard) are not the same word here.
  const pairs = t.pairs.filter(([l, w]) => lineNot(l) === isNot(words, w));
  const paired = new Set(pairs.map(([, w]) => w));
  const saidLine = new Set(pairs.map(([l]) => l));
  const numbers = numbersOf(t, script, words);
  const fixed = numbers.extra.filter((n) => putRight(n, numbers, words));
  // "pehli galti 1", "number 3": he counts his points. "1" is also how the recogniser writes "ek" (a).
  const small = (n) => (n.value === 1 && (!UNIT_OF.has(words[n.i1 + 1]?.t) || script.some((w) => w.t === 'ek' || w.t === 'one'))) || (n.value < 10 && Number.isInteger(n.value) && !UNIT_OF.has(words[n.i1 + 1]?.t) && words.slice(Math.max(0, n.i0 - 2), n.i0).some((w) => COUNTED.test(w.t)));
  const extra = numbers.extra.filter((n) => !fixed.includes(n) && !(small(n) && !numbers.lost.length));

  const inFix = (i) => fixed.some((n) => i > n.i1 && i <= n.i1 + 4 && numbers.said.some((x, k) => numbers.matched[k] && x.i0 > i && x.i0 - n.i1 <= 4));
  const unsaidNots = script.map((_, l) => l).filter((l) => lineNot(l) && !saidLine.has(l));
  const inPlace = (i) => unsaidNots.some((l) => placeOf(l, pairs, t, words).includes(words[i])); // one negation said for another
  const again = (i) => pairs.some(([, w]) => words[w].t === words[i].t && Math.abs(w - i) <= 4); // said twice
  const nots = range(t.i0, t.i1).filter((i) => !paired.has(i) && isNot(words, i) && !inFix(i) && !again(i) && !inPlace(i));
  const shares = range(t.i0, t.i1).filter((i) => !paired.has(i) && SHARES.has(words[i].t) && !script.some((w) => SHARES.has(w.t)));

  // A turning word goes with the added words around it ("bilkul nahi"), a number with all of its words.
  const grow = (i0, i1) => {
    let [a, b] = [i0, i1];
    while (a > t.i0 && !paired.has(a - 1)) a -= 1;
    while (b < t.i1 && !paired.has(b + 1)) b += 1;
    return [a, b];
  };
  const own = (n) => [n.i0, unitAfter(words, n) && numbers.turned.includes(n) ? n.i1 + 1 : n.i1];
  const spans = [...nots.map((i) => grow(i, i)), ...shares.map((i) => [i, i]), ...extra.map((n) => (paired.has(n.i0) || paired.has(n.i1) ? own(n) : nots.length ? grow(n.i0, n.i1) : own(n))), ...numbers.turned.map(own), ...(numbers.swapped.length ? [[numbers.swapped[0].i0, numbers.swapped.at(-1).i1]] : [])].sort((a, b) => a[0] - b[0]);

  const lostNot = unsaidNots.find((l) => !placeOf(l, pairs, t, words).some((w, k, all) => isNot(all, k) || NOT_MISHEARD.test(w.t)));
  const lonely = lonelyChange(script, pairs, t, words); // "ek minute" for "do minute"
  // A number in whose place he said something unclear is not named: the recogniser may only have heard it badly.
  const lostNumber = numbers.lost.find((n) => !range(n.i0, n.i1).some((l) => saidLine.has(l)) && placeOf(n.i0, pairs, t, words).every((w) => line.tokens.includes(w.t)));
  return { spans: lonely ? [...spans, lonely] : spans, missing: lostNot !== undefined ? script[lostNot].t : lostNumber ? spoken(script, lostNumber.i0, lostNumber.i1) : null };
}

/** A small number that is only sometimes one ("ek", "do"): said where the script has another number. */
function lonelyChange(script, pairs, t, words) {
  const value = (w) => ({ ek: 1, do: 2, one: 1 })[w.t] ?? numbersIn([w])[0]?.value; // hinglish-ok: number words he says
  for (const [l, w] of script.entries()) {
    if (value(w) === undefined || pairs.some(([k]) => k === l) || !UNIT_OF.has(script[l + 1]?.t)) continue;
    const before = pairs.find(([k]) => k === l - 1);
    const after = pairs.find(([k]) => k === l + 1);
    const at = after ? after[1] - 1 : before ? before[1] + 1 : -1;
    if (at < t.i0 || at > t.i1 || pairs.some(([, x]) => x === at)) continue;
    if (value(words[at]) !== undefined && value(words[at]) !== value(w) && !numbersIn(words, at, at).length) return [at, at];
  }
  return null;
}

/** The indices of his words inside a telling that turn the line's meaning, and every word of a number he said for the script's: never a slip to cut. */
export function turningWords(t, line, words) {
  const paired = new Set(t.pairs.map(([, w]) => w));
  const numbers = numbersIn(words, t.i0, t.i1).map((n) => [n.i0, n.i1]).filter(([a, b]) => range(a, b).some((i) => paired.has(i)));
  return new Set([...changesOf(t, line, words).spans, ...numbers].flatMap(([a, b]) => range(a, b)));
}

/** What a telling changes in the line's meaning: { kind: 'added' | 'missing', text }, or null. */
export function changeIn(t, line, words) {
  const { spans, missing } = changesOf(t, line, words);
  if (spans.length) return { kind: 'added', text: spoken(words, spans[0][0], Math.max(...spans.filter(([a]) => a <= spans[0][1] + 1).map(([, b]) => b))) };
  return missing === null ? null : { kind: 'missing', text: missing };
}

/**
 * Words he said in one breath right before or after a kept line that turn it ("aisa bilkul nahi hai ki ...", "... free hai
 * bilkul nahi", "... 500 rupaye hai, sorry, 900 rupaye"): the cut leaves them out. { kind: 'cut', text, start, end }, or null.
 * `held`: word indices that belong to a telling of some line.
 */
export function cutBeside(t, line, words, held, fillers) {
  const script = scriptWords(line);
  const own = numbersIn(script);
  const lineWord = (w, letters) => w.t.length >= letters && line.tokens.includes(w.t);
  const walk = (from, step) => {
    const out = [];
    for (let i = from; words[i] && out.length < BESIDE_WORDS && !held.has(i); i += step) {
      const gap = step > 0 ? words[i].s - words[i - 1].e : words[i + 1].s - words[i].e;
      if (gap > (step < 0 && out.length === 1 && THAT.has(words[out[0]].t) ? PAUSE : BREATH)) break;
      out.push(i);
    }
    return step > 0 ? out : out.reverse();
  };
  const isNoise = (i) => fillers.has(words[i].t) || NOISE.has(words[i].t);
  const saysMore = (i) => !isNot(words, i) && !isNoise(i);
  // After the line: "bilkul nahi" at once, or later in a clause about the line's own words. A sentence of his own with a
  // "nahi" somewhere in it is not about the line.
  const turnsAfter = (run) => {
    const aside = (i) => (words[i - 1].t === 'pata' && i - 1 === run[0]) || /^bh(?:oo|u)l/.test(words[i + 1]?.t ?? ''); // hinglish-ok: "who knows", "do not forget"
    const nots = run.filter((i) => isNot(words, i) && !aside(i));
    const about = run.some((i) => lineWord(words[i], 4));
    const repeat = script.some((_, l) => isNot(script, l)) && run.filter(saysMore).every((i) => lineWord(words[i], 1)); // the line's own negation again
    if (nots.length && !repeat && run.some(saysMore) && (nots[0] - run[0] < NEAR_WORDS || about)) return true;
    if (nots.length === 1 && nots[0] === run[0] && !repeat && words[run[0]].s - words[run[0] - 1].e <= LONE && !run.some(isNoise)) return true;
    const others = numbersIn(words, run[0], run.at(-1)).filter((n) => !own.some((o) => sameNumber(o, n)));
    const sameUnit = (n) => own.some((o) => unitAfter(words, n) && unitAfter(words, n) === unitAfter(script, o));
    return own.length > 0 && others.length > 0 && (about || others.some(sameUnit) || run.some((i) => isNot(words, i) || PUT_RIGHT.has(words[i].t)));
  };
  // Before the line a "nahi" speaks of it only through "ki" or a word of thinking ("aisa nahi hai ki ...", "mat socho ..."), as
  // "kabhi mat", or right at its verb ("nahi | karna hai").
  const turnsBefore = (run) => {
    const [last, before] = [run.at(-1), run.at(-2)];
    if (!run.some((i) => isNot(words, i))) return false;
    if (THAT.has(words[last].t)) return true;
    if (before !== undefined && isNot(words, before) && THINK.test(words[last].t)) return true;
    return isNot(words, last) && (PROHIBITS.has(words[last].t) || STRONG.has(words[before]?.t) || (run.length === 1 && VERB.test(line.tokens[0])));
  };
  const [after, before] = [walk(t.i1 + 1, 1), walk(t.i0 - 1, -1)];
  const run = after.length && turnsAfter(after) ? after : before.length && turnsBefore(before) ? before : null;
  return run ? { kind: 'cut', text: spoken(words, run[0], run.at(-1)), start: words[run[0]].s, end: words[run.at(-1)].e } : null;
}

/**
 * A telling the matcher ended early because of the words he added before the line's last word ("free bilkul bhi nahi |
 * hai"): run on to that word when a negation is among them, else as it is. Never into words of another line (`held`).
 */
export function toLastWord(t, line, words, held) {
  const last = line.tokens.length - 1;
  if (!t.pairs.length || t.pairs.at(-1)[0] === last) return t;
  const added = [];
  for (let i = t.i1 + 1; i < words.length && added.length <= TAIL_WORDS; i += 1) {
    if (held.has(i) || words[i - 1].stop || words[i].s - words[i - 1].e > BREATH) return t;
    const sim = tokenSim(line.tokens[last], words[i].t);
    if (sim >= SAME_WORD && added.some((w) => isNot(words, w))) {
      return { ...t, i1: i, end: words[i].e, coverage: Math.min(1, t.coverage + sim / line.tokens.length), pairs: [...t.pairs, [last, i]], inserted: [...t.inserted, ...added] };
    }
    added.push(i);
  }
  return t;
}

/**
 * A telling never starts or ends inside a number: "5 point | 6 aa gaya" takes in the "5 point", and the script's own word
 * before it ("GPT"), unless they belong to another line (`held`).
 */
export function wholeNumbers(t, line, words, held) {
  if (!t.pairs.length) return t;
  const own = numbersIn(scriptWords(line)).map((n) => n.digits);
  const near = numbersIn(words, Math.max(0, t.i0 - NUMBER_WORDS), Math.min(words.length - 1, t.i1 + NUMBER_WORDS))
    .map((n) => (n.run && own.includes(n.run.digits) ? n.run : n));
  const free = (from, to) => range(from, to).every((i) => !held.has(i));
  let { i0, i1 } = t;
  const first = near.find((n) => n.i0 < i0 && n.i1 >= i0);
  if (first && free(first.i0, i0 - 1)) {
    i0 = first.i0;
    for (let l = t.pairs[0][0] - 1; l >= 0 && i0 > 0 && !held.has(i0 - 1) && words[i0].s - words[i0 - 1].e <= LONE; l -= 1) if (line.tokens[l] === words[i0 - 1].t) i0 -= 1;
  }
  const last = near.find((n) => n.i0 <= i1 && n.i1 > i1);
  if (last && free(i1 + 1, last.i1)) i1 = last.i1;
  return i0 === t.i0 && i1 === t.i1 ? t : { ...t, i0, i1, start: words[i0].s, end: words[i1].e };
}
