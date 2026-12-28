// The story from his takes, line by line (review 104 by hand, now the app): for each script line the best telling
// across all takes; lines that follow each other in one take stay one piece, so the pause between them is his own;
// a line no take holds is "missing" and waits for his OK (a story line is never dropped without asking); the other
// tellings are left out with a reason (a retake not used, a false start); his slips and the sentences he added are cut
// out of the pieces. Pure: words in, a plan out. The sound decides the exact cut points later (cut.js).
import { findTellings } from './align.js';
import { tokenSim } from './tokens.js';
import { changeIn, cutBeside, toLastWord, turningWords, wholeNumbers } from './meaning.js';
import { isNumberWord } from './spoken-numbers.js';

// Why a cut-out he marked "do not use" was made: cut.js takes such a part out whole.
export const MARKED_WHY = 'marked not to use';

// Fillers and restarts he says (Hinglish and English), as normalised tokens.
export const FILLERS = new Set(['um', 'umm', 'uh', 'uhh', 'hmm', 'aa', 'aaa', 'ah', 'eh', 'matlab', 'basically', 'sorry', 'wait', 'dobara', 'retake', 'phirse', 'chalo', 'haan', 'acha', 'achha', 'ok', 'okay']); // hinglish-ok: filler-word detection list for transcript analysis — these are words the speaker says, not UI strings

const ELIGIBLE = 0.6; // a telling holding less of the line is not used
const FULL = 0.9; // a telling holding this much of the line, its last word too, is a full one
const MERGE_GAP = 3.0; // s: two lines this close in one take, in order, stay one piece
const FALSE_START_WINDOW = 8; // s: a partial telling this soon before a fuller one is a false start
// What a take plan holds (src/content/package-schema.js takePlan): pieces, lines and cut-outs in one piece, parts left out.
const MAX_PIECES = 120;
const MAX_PIECE_LINES = 100;
const MAX_PIECE_CUTOUTS = 30;
const MAX_LEFT_OUT = 200;
// A line said in his own order ("abhi official pricing features" for "Pricing aur features abhi official", 20 Oct 2026):
// the in-order match misses the words he moved. When no telling holds enough of the line in order, a telling's stretch
// (OTHER_ORDER_WORDS either side, within OTHER_ORDER_SECONDS) is matched in any order; this much of the line makes it usable.
const OTHER_ORDER = 0.65;
const OTHER_ORDER_WORDS = 3;
const OTHER_ORDER_SECONDS = 1.5;
const SAME_WORD = 0.6;
// A chosen telling whose line's first or last words were not heard: as many heard words just before or after it (within
// EDGE_SECONDS, none another kept line's) are those words, misheard ("abhi ophis praijri" for "Abhi official pricing",
// 20 Oct 2026). They stay with the line instead of being cut out between two pieces.
const EDGE_SECONDS = 4;
// A telling whose line's last words were not heard ends where he ended that sentence: up to the next stop he made (a
// full stop or comma the transcript wrote), within SENTENCE_SECONDS and SENTENCE_WORDS (20 Oct 2026: "...ab sirf kuch |
// dinon mein woh bana lete hain, kuch bhi nahi lagte hain." was cut after "kuch").
const SENTENCE_SECONDS = 5;
const SENTENCE_WORDS = 15;
// A line no take seems to hold, said where it belongs: its two neighbours kept in one take, in order, with half to twice
// the line's length of speech between them (20 Oct 2026: 7 s of a script line came back as other words).
const BY_PLACE = Object.freeze({ min: 0.5, max: 2, minWords: 6 });
// His speaking rate the script is timed by (src/scripting/fb-cut.js WORDS_PER_SECOND: the same number).
const WORDS_PER_SECOND = 2.6;

// Whether a word touches a part he left out (1 ms of slack: two clocks are compared after rounding).
const touches = (w, x) => w.s < x.to - 0.001 && w.e > x.from + 0.001;

/**
 * The indices of a take's words he marked "do not use": take.marked, else take.exclude. They differ only at a join,
 * where exclude also holds Edit's trims: those choose another telling, and a line with no other keeps playing
 * (caption-follow.js counts on that).
 */
const markedOf = (take) => new Set(take.words.flatMap((w, k) => ((take.marked ?? take.exclude ?? []).some((x) => touches(w, x)) ? [k] : [])));

/**
 * The piece with every marked word inside it cut out, run by run. A word is left to play only by not being marked: the
 * other cut-outs are placed by sound and can miss, and a piece can cross words nobody chose (one word between two lines).
 */
function withMarkedCut(piece, words, marked) {
  const runs = [];
  words.forEach((w, k) => {
    if (!marked.has(k) || !touches(w, { from: piece.start, to: piece.end })) return;
    const last = runs.at(-1);
    if (last && last.at(-1) === k - 1) last.push(k);
    else runs.push([k]);
  });
  if (!runs.length) return piece;
  const cuts = runs.map((run) => ({ start: Math.max(piece.start, words[run[0]].s), end: Math.min(piece.end, words[run.at(-1)].e), text: run.map((k) => words[k].t).join(' '), why: MARKED_WHY }));
  // A cut wholly inside one of these says nothing more (one that can also be cut the other way stays).
  const others = piece.cutouts.filter((c) => c.alt || !cuts.some((m) => m.start <= c.start && m.end >= c.end));
  return { ...piece, cutouts: [...others, ...cuts].sort((a, b) => a.start - b.start) };
}

/**
 * A telling matched again in any order (see OTHER_ORDER): with enough of the line it is usable, all of its words his
 * (nothing inside it is cut as a slip: his own order is not a slip); else the telling as it was.
 */
function inOtherOrder(t, line, words, marked) {
  let from = t.i0;
  let to = t.i1;
  while (from > 0 && t.i0 - from < OTHER_ORDER_WORDS && t.start - words[from - 1].e <= OTHER_ORDER_SECONDS) from -= 1;
  while (to < words.length - 1 && to - t.i1 < OTHER_ORDER_WORDS && words[to + 1].s - t.end <= OTHER_ORDER_SECONDS) to += 1;
  const free = new Set(Array.from({ length: to - from + 1 }, (_, k) => from + k).filter((w) => !marked.has(w)));
  const pairs = [];
  let sum = 0;
  line.tokens.forEach((tok, l) => {
    let bestW = -1;
    let bestSim = 0;
    for (const w of free) {
      const sim = tokenSim(tok, words[w].t);
      if (sim > bestSim) [bestW, bestSim] = [w, sim];
    }
    if (bestSim < SAME_WORD) return;
    free.delete(bestW);
    pairs.push([l, bestW]);
    sum += bestSim;
  });
  if (!pairs.length || sum / line.tokens.length < OTHER_ORDER) return t;
  const ix = pairs.map(([, w]) => w);
  const i0 = Math.min(...ix);
  const i1 = Math.max(...ix);
  return { ...t, i0, i1, start: words[i0].s, end: words[i1].e, coverage: ELIGIBLE, pairs: [...pairs].sort((a, b) => a[1] - b[1]), inserted: [], misheard: [], reordered: true };
}

/** A telling's own score, 0–1: how much of the line, whether it ends, how fluent, and a retake's small bonus. */
function scoreOf(t, line, words) {
  const lastHeard = t.pairs.some(([l]) => l === line.tokens.length - 1);
  const inserted = t.inserted.map((i) => words[i].t);
  const fillers = inserted.filter((w) => FILLERS.has(w)).length;
  let gaps = 0;
  for (let k = 1; k < t.pairs.length; k += 1) if (words[t.pairs[k][1]].s - words[t.pairs[k - 1][1]].e > 1.2) gaps += 1;
  const fluency = Math.max(0, 1 - 0.05 * (inserted.length - fillers) - 0.1 * fillers - 0.1 * gaps);
  return 0.6 * t.coverage + 0.15 * (lastHeard ? 1 : 0) + 0.2 * fluency + 0.05 * (t.retakeRank ?? 0);
}

/**
 * Which inserted words inside a telling are a slip to cut: a repeat of a word next to it, a filler, or two or more in a
 * row. Never words that change what the line says ("bilkul nahi", "nahi 900": meaning.js): those stay as he said them.
 */
function slipsOf(t, line, words) {
  const turning = turningWords(t, line, words);
  const runs = [];
  const misheard = new Set(t.misheard ?? []);
  for (const i of t.inserted.filter((w) => !misheard.has(w))) {
    const last = runs[runs.length - 1];
    if (last && i === last[last.length - 1] + 1) last.push(i);
    else runs.push([i]);
  }
  const matched = new Set(t.pairs.map(([, w]) => w));
  return runs.filter((run) => {
    if (run.some((i) => turning.has(i))) return false;
    const near = [run[0] - 1, run[run.length - 1] + 1].filter((w) => matched.has(w)).map((w) => words[w].t);
    return run.length >= 2 || run.some((i) => FILLERS.has(words[i].t) || near.includes(words[i].t));
  });
}

/**
 * A repeat slip can be cut either way: "case ka case" is "case ka | case" or "case | ka case". The other way, when
 * the word after the slip (or before it) is the same word, kept: { start, end, text }, or null. The sound decides.
 */
function altOf(run, t, words) {
  const matched = new Set(t.pairs.map(([, w]) => w));
  const span = (ix) => ({ start: words[ix[0]].s, end: words[ix[ix.length - 1]].e, text: ix.map((w) => words[w].t).join(' ') });
  const next = run[run.length - 1] + 1;
  if (matched.has(next) && words[next].t === words[run[0]].t) return span([...run.slice(1), next]);
  const prev = run[0] - 1;
  if (prev >= 0 && matched.has(prev) && words[prev].t === words[run[run.length - 1]].t) return span([prev, ...run.slice(0, -1)]);
  return null;
}

/** The telling run on to the end of his sentence (see SENTENCE_SECONDS), or null when no stop comes soon enough. */
function toSentenceEnd(t, words, taken) {
  if (words[t.i1].stop) return null; // it already ends a sentence
  for (let i = t.i1 + 1, n = 1; i < words.length && n <= SENTENCE_WORDS; i += 1, n += 1) {
    if (taken.has(i) || words[i].e - t.end > SENTENCE_SECONDS) return null;
    if (words[i].stop) return i;
  }
  return null;
}

/**
 * A chosen telling with its line's unheard first or last words taken from just around it (see EDGE_SECONDS); a line
 * whose last word was not heard runs on to the end of his sentence (see SENTENCE_SECONDS) when he ended one soon.
 */
function withEdges(t, line, words, taken) {
  if (t.byPlace || !t.pairs.length) return t;
  const ls = t.pairs.map(([l]) => l);
  const endUnheard = !ls.includes(line.tokens.length - 1);
  const stop = endUnheard ? toSentenceEnd(t, words, taken) : null;
  if (t.reordered) return stop === null ? t : { ...t, i1: stop, end: words[stop].e };
  let i0 = t.i0;
  let i1 = stop ?? t.i1;
  // A filler is never a misheard script word: the edge stops at one (it is cut with the slips as before).
  const free = (w) => !taken.has(w) && !FILLERS.has(words[w].t);
  for (let k = Math.min(...ls); k > 0 && i0 > 0 && free(i0 - 1) && t.start - words[i0 - 1].s <= EDGE_SECONDS; k -= 1) i0 -= 1;
  if (stop === null) for (let k = line.tokens.length - 1 - Math.max(...ls); k > 0 && i1 < words.length - 1 && free(i1 + 1) && words[i1 + 1].e - t.end <= EDGE_SECONDS; k -= 1) i1 += 1;
  return i0 === t.i0 && i1 === t.i1 ? t : { ...t, i0, i1, start: words[i0].s, end: words[i1].e };
}

/**
 * A missing line kept by its place between its two kept neighbours (see BY_PLACE), or null. Only a line long enough to
 * tell from an aside (BY_PLACE.minWords), and only when at least one of its own words (not a short common one) was
 * heard there: an aside of the same length shares none. Words he marked "do not use" are not heard there.
 */
function byItsPlace(line, prev, next, words, marked) {
  if (!prev || !next || prev.take !== next.take || next.start <= prev.end || line.tokens.length < BY_PLACE.minWords) return null;
  const ix = words.map((w, k) => k).filter((k) => k > prev.i1 && k < next.i0 && !marked.has(k));
  if (!ix.length) return null;
  const [i0, i1] = [ix[0], ix[ix.length - 1]];
  const cut = [...marked].filter((k) => k > i0 && k < i1).reduce((n, k) => n + words[k].e - words[k].s, 0);
  const said = words[i1].e - words[i0].s - cut;
  const expected = line.tokens.length / WORDS_PER_SECOND;
  if (said < expected * BY_PLACE.min || said > expected * BY_PLACE.max) return null;
  const own = line.tokens.filter((t) => t.length >= 4);
  if (!own.some((t) => ix.some((k) => tokenSim(t, words[k].t) >= 0.85))) return null;
  return { take: prev.take, i0, i1, start: words[i0].s, end: words[i1].e, coverage: 0, pairs: [], inserted: [], misheard: [], byPlace: true, score: 0 };
}

const SEARCHED_TAKES = 40;
const searched = new Map(); // the words of a take, as one text -> { a line's tokens -> its tellings }
/**
 * Every telling of a line in a take. The search takes most of the time of a long talk, and its story is chosen again at every step of Edit with the
 * same lines and words: what was found is kept for the last takes that were read. The tellings are shared: a caller copies, never changes them.
 */
function tellingsIn(words) {
  const key = words.map((w) => `${w.t} ${w.s} ${w.e}`).join();
  const known = searched.get(key) ?? new Map();
  searched.delete(key); // the takes read last stay
  searched.set(key, known);
  if (searched.size > SEARCHED_TAKES) searched.delete(searched.keys().next().value);
  return (tokens) => {
    const name = tokens.join(' ');
    if (!known.has(name)) known.set(name, findTellings(tokens, words, { minCoverage: 0.3 }));
    return known.get(name);
  };
}

/**
 * The tellings of a line pinned to a place, with the one at that place: the search stops at the first 4 places its words
 * are said, and a small word said alone ("और" after a pause) has more. None inside the pin: its words alone are searched.
 */
function atItsPlace(found, line, take, pin) {
  if (pin?.takeId !== take.id || found.some((t) => t.start >= pin.start - 0.001 && t.end <= pin.end + 0.001)) return found;
  const at = take.words.findIndex((w) => w.s >= pin.start - 0.001);
  if (at < 0) return found;
  const moved = (w) => w + at;
  const there = findTellings(line.tokens, take.words.slice(at).filter((w) => w.e <= pin.end + 0.001), { minCoverage: 0.3, max: 1 });
  return [...found, ...there.map((t) => ({ ...t, i0: moved(t.i0), i1: moved(t.i1), pairs: t.pairs.map(([l, w]) => [l, moved(w)]), inserted: t.inserted.map(moved), misheard: t.misheard.map(moved) }))];
}

/**
 * The plan: { lines: [{ id, sceneId, text, status: 'kept' | 'missing' | 'dropped', take?, start?, end?, coverage?, why, check? }],
 * leftOut: [{ lineId, take, start, end, why }], pieces: [{ take, start, end, lineIds, cutouts: [{ start, end, text, why }] }] }.
 * lines: scriptLines(pkg); takes: [{ id, words: [{ t, s, e }] (tokens, in time order), exclude?: [{ from, to }] }];
 * drop: ids of lines he left out although a take holds them — never chosen ('dropped', with where its best telling
 * is, to play it), so a piece around one is cut in two and its words are never joined.
 */
export function chooseStory(lines, takes, { drop = new Set(), leave = new Set(), choices = [] } = {}) {
  const wordsOf = new Map(takes.map((t) => [t.id, t.words]));
  const excluded = (take, s, e) => (take.exclude ?? []).some((x) => s < x.to && e > x.from);
  const marked = new Map(takes.map((t) => [t.id, markedOf(t)]));
  // Every telling of every line, with its score; a later telling of a line in the same take ranks as a retake.
  // Down to 30 % of the line: such a part is never used (ELIGIBLE), but it shows a false start for what it is.
  const selected = new Map(choices.map((choice) => [choice.lineId,choice]));
  const searches = new Map(takes.map((take) => [take.id, tellingsIn(take.words)]));
  const found = lines.map((line) => takes.flatMap((take) => atItsPlace(searches.get(take.id)(line.tokens), line, take, selected.get(line.id)).map((t) => ({ ...t, take: take.id }))));
  // Whose words are whose: a telling is never run on into the words of another one.
  const holders = new Map(takes.map((take) => [take.id, new Map()]));
  for (const t of found.flat()) if (t.coverage >= ELIGIBLE) for (let w = t.i0; w <= t.i1; w += 1) holders.get(t.take).set(w, [...(holders.get(t.take).get(w) ?? []), t]);
  const heldBeside = (t) => ({ has: (w) => marked.get(t.take).has(w) || (holders.get(t.take).get(w) ?? []).some((o) => o !== t) });
  const candidates = lines.map((line, i) => {
    const all = found[i].map((t) => wholeNumbers(toLastWord(t, line, wordsOf.get(t.take), heldBeside(t)), line, wordsOf.get(t.take), heldBeside(t)))
      .filter((t) => !excluded(takes.find((take) => take.id === t.take), t.start, t.end));
    for (const take of takes) {
      const own = all.filter((t) => t.take === take.id).sort((a, b) => a.start - b.start);
      own.forEach((t, k) => { t.retakeRank = own.length > 1 ? k / (own.length - 1) : 0; });
    }
    // Nothing in order holds enough of the line: perhaps he said it in his own order.
    const tellings = all.some((t) => t.coverage >= ELIGIBLE) ? all : all.map((t) => inOtherOrder(t, line, wordsOf.get(t.take), marked.get(t.take)));
    return tellings.map((t) => ({ ...t, score: scoreOf(t, line, wordsOf.get(t.take)), change: t.coverage >= ELIGIBLE ? changeIn(t, line, wordsOf.get(t.take)) : null }));
  });
  const usable = candidates.map((c) => c.filter((t) => t.coverage >= ELIGIBLE));
  const eligible = usable.map((c, i) => {
    if (drop.has(lines[i].id)) return [];
    const choice = selected.get(lines[i].id);
    if (choice) return c.filter((t) => t.take === choice.takeId && t.start >= choice.start - 0.001 && t.end <= choice.end + 0.001);
    // A telling that changes what the line says ("free nahi hai" for "free hai") is not used while a full one says the script.
    const full = c.some((t) => t.change) ? c.filter((t) => !t.change && t.coverage >= FULL && t.pairs.some(([l]) => l === lines[i].tokens.length - 1)) : [];
    return full.length ? full : c;
  });
  // Best path over the lines: each line's telling score, plus a bonus for staying in one take in order.
  const link = (a, b) => {
    if (!a || !b || a.take !== b.take) return 0;
    if (b.start >= a.end - 0.05) return b.start - a.end <= MERGE_GAP ? 0.35 : 0.1;
    return -0.1;
  };
  const best = []; // per line: [{ score, from }] per eligible telling
  for (let k = 0; k < lines.length; k += 1) {
    const prevK = (() => { for (let j = k - 1; j >= 0; j -= 1) if (eligible[j].length) return j; return -1; })();
    best.push(eligible[k].map((t) => {
      if (prevK < 0) return { score: t.score, from: -1 };
      const adjacent = prevK === k - 1;
      let top = { score: -Infinity, from: -1 };
      eligible[prevK].forEach((p, pi) => {
        const s = best[prevK][pi].score + t.score + (adjacent ? link(p, t) : 0);
        if (s > top.score) top = { score: s, from: pi };
      });
      return top;
    }));
  }
  const chosen = new Array(lines.length).fill(null);
  let k = lines.length - 1;
  while (k >= 0 && !eligible[k].length) k -= 1;
  let pick = k >= 0 ? best[k].reduce((bi, b, i) => (b.score > best[k][bi].score ? i : bi), 0) : -1;
  while (k >= 0 && pick >= 0) {
    chosen[k] = eligible[k][pick];
    const from = best[k][pick].from;
    k -= 1;
    while (k >= 0 && !eligible[k].length) k -= 1;
    pick = from;
  }
  lines.forEach((line, i) => {
    if (chosen[i] || selected.has(line.id) || drop.has(line.id) || leave.has(line.id) || i === 0 || i === lines.length - 1) return;
    chosen[i] = byItsPlace(line, chosen[i - 1], chosen[i + 1], wordsOf.get(chosen[i - 1]?.take) ?? [], marked.get(chosen[i - 1]?.take) ?? new Set());
  });
  // "... free | ads nahi hai": the first line never borrows the next one's "hai", or both lines play the same words.
  chosen.forEach((t, i) => {
    const next = chosen.slice(i + 1).find(Boolean);
    if (!t || !next || next.take !== t.take || next.i0 <= t.i0 || next.i0 > t.i1 || selected.has(lines[i].id)) return;
    const own = t.pairs.filter(([, w]) => w < next.i0);
    const i1 = own.at(-1)?.[1];
    if (!own.length || t.pairs.length - own.length > 1 || t.pairs.at(-1)[1] === i1 + 1) return; // said right on: its own word
    const lent = next.pairs.some(([, w]) => w === t.pairs.at(-1)[1]); // else the word was this line's own, with what it says
    chosen[i] = { ...t, ...(lent ? {} : { said: t.change }), pairs: own, i1, end: wordsOf.get(t.take)[i1].e, coverage: own.length / lines[i].tokens.length, inserted: t.inserted.filter((w) => w < i1) };
  });
  const taken = new Map(takes.map((tk) => [tk.id, new Set()]));
  chosen.forEach((t) => { if (t) for (let w = t.i0; w <= t.i1; w += 1) taken.get(t.take).add(w); });
  chosen.forEach((t, i) => {
    if (!t) return;
    // Never run on into another line's words, nor into a word he marked "do not use".
    const blocked = { has: (w) => taken.get(t.take).has(w) || marked.get(t.take).has(w) };
    const edged = wholeNumbers(withEdges(t, lines[i], wordsOf.get(t.take), blocked), lines[i], wordsOf.get(t.take), { has: (w) => (w < t.i0 || w > t.i1) && blocked.has(w) });
    for (let w = edged.i0; w <= edged.i1; w += 1) taken.get(t.take).add(w);
    chosen[i] = edged;
  });
  // What he should hear before he approves: the kept telling changes what the line says, words right beside it that turn it
  // are cut, or a later telling of it says something else. { kind: 'added' | 'missing' | 'cut', text, other?: { take, start, end } }.
  const takeAt = new Map(takes.map((tk, n) => [tk.id, n]));
  const isLater = (a, b) => (a.take === b.take ? a.start >= b.end - 0.05 : takeAt.get(a.take) > takeAt.get(b.take));
  const checkOf = (t, i) => {
    // Read again: the words taken in at its edges (withEdges) are in the video too.
    const here = changeIn(t, lines[i], wordsOf.get(t.take)) ?? t.said;
    if (here) return here;
    const held = { has: (w) => taken.get(t.take).has(w) || holders.get(t.take).has(w) };
    const cut = t.pairs.length ? cutBeside(t, lines[i], wordsOf.get(t.take), held, FILLERS) : null;
    if (cut) return cut;
    // A later telling with its number not heard is only a worse one; with another number or a "no" it may be his second thought.
    const says = (o) => o.change && !(o.change.kind === 'missing' && isNumberWord(o.change.text.split(' ')[0]));
    const other = usable[i].filter((o) => says(o) && isLater(o, t)).reduce((last, o) => (last && isLater(last, o) ? last : o), null);
    return other ? { ...other.change, other: { take: other.take, start: other.start, end: other.end } } : null;
  };
  const planLines = lines.map((line, i) => {
    const t = chosen[i];
    // His drop: where the line was said best stays known (to play it, and to put it back). A line pinned to where it was
    // said stays known there, also when the same words were said better elsewhere.
    const pin = selected.get(line.id);
    const pinned = (t) => Number(Boolean(pin) && t.take === pin.takeId && t.start >= pin.start - 0.001 && t.end <= pin.end + 0.001);
    const best = drop.has(line.id) ? [...usable[i]].sort((a, b) => pinned(b) - pinned(a) || b.score - a.score)[0] : null;
    if (best) return { id: line.id, sceneId: line.sceneId, text: line.text, status: 'dropped', take: best.take, start: best.start, end: best.end, coverage: best.coverage, why: 'left out by you' };
    if (!t) {
      // Half the line or more said somewhere is worth naming; a word or two in common is chance.
      const partial = [...candidates[i]].sort((a, b) => b.coverage - a.coverage).find((c) => c.coverage >= 0.5);
      return { id: line.id, sceneId: line.sceneId, text: line.text, status: 'missing', why: partial ? `only part of it was said (${Math.round(partial.coverage * 100)}%, ${partial.take} at ${partial.start.toFixed(1)} s)` : 'not said in any take' };
    }
    const check = checkOf(t, i);
    return { id: line.id, sceneId: line.sceneId, text: line.text, status: 'kept', ...(check ? { check } : {}), take: t.take, start: t.start, end: t.end, coverage: t.coverage, why: t.byPlace ? 'heard poorly: kept by its place between the lines around it' : t.reordered ? 'said in your own order and words' : candidates[i].length > 1 ? `best of ${candidates[i].length} tellings` : 'the only telling' };
  });
  // Left out, with a reason: a partial telling just before a fuller one is a false start; the rest are retakes not used.
  const leftOut = [];
  // Words another kept line already uses are that line's ("Wahan pe ek" opens two lines): never a retake of this one.
  const usedBy = (t) => chosen.some((c, j) => c && c !== t && c.take === t.take && Math.min(c.end, t.end) - Math.max(c.start, t.start) > 0.5 * (t.end - t.start));
  lines.forEach((line, i) => {
    if (drop.has(line.id)) return; // his own choice, shown on the line itself
    for (const t of candidates[i]) {
      if (t === chosen[i] || usedBy(t)) continue;
      const fuller = candidates[i].find((o) => o !== t && o.take === t.take && o.start > t.end && o.start - t.end <= FALSE_START_WINDOW && o.coverage > t.coverage);
      // A small part with no fuller telling right after it is a chance overlap of a few words, not worth a line.
      if (fuller || t.coverage >= 0.5) leftOut.push({ lineId: line.id, take: t.take, start: t.start, end: t.end, why: fuller ? 'a false start' : 'a retake not used' });
    }
  });
  // Pieces: chosen tellings that follow each other in one take; what lies between or inside them that is not the
  // script (a sentence he added, a slip) is cut out.
  const holds = (p) => p.lineIds.length <= MAX_PIECE_LINES && withMarkedCut(p, wordsOf.get(p.take), marked.get(p.take)).cutouts.length <= MAX_PIECE_CUTOUTS;
  const piecesAcross = (gap) => chosen.reduce((pieces, t, i) => {
    if (!t) return pieces;
    const words = wordsOf.get(t.take);
    const last = pieces[pieces.length - 1];
    const prevChosen = i > 0 ? chosen[i - 1] : null;
    const cutouts = slipsOf(t, lines[i], words).map((run) => {
      const alt = altOf(run, t, words);
      return { start: words[run[0]].s, end: words[run[run.length - 1]].e, text: run.map((w) => words[w].t).join(' '), why: 'a slip', ...(alt ? { alt } : {}) };
    });
    if (last && prevChosen && last.take === t.take && t.start >= last.end - 0.05 && t.start - last.end <= gap) {
      // Words between two lines are added words, except where a line's own end or start was not heard: words that
      // close may be those, misheard (as many as the line is missing there).
      // A line kept by its place has no matched word: all of it counts as unheard, so nothing beside it is cut.
      const prevMissing = prevChosen.pairs.length ? lines[i - 1].tokens.length - 1 - Math.max(...prevChosen.pairs.map(([l]) => l)) : lines[i - 1].tokens.length;
      const nextMissing = t.pairs.length ? Math.min(...t.pairs.map(([l]) => l)) : lines[i].tokens.length;
      const all = words.filter((w) => w.s >= last.end && w.e <= t.start);
      // (More words missing than there are between: they may all be the lines' own, misheard; nothing is cut.)
      const between = all.slice(Math.max(0, prevMissing), Math.max(0, all.length - Math.max(0, nextMissing)));
      const added = between.length >= 2 || between.some((w) => FILLERS.has(w.t)) ? [{ start: between[0].s, end: between[between.length - 1].e, text: between.map((w) => w.t).join(' '), why: 'not in the script' }] : [];
      const joined = { ...last, end: t.end, lineIds: [...last.lineIds, lines[i].id], cutouts: [...last.cutouts, ...added, ...cutouts] };
      if (holds(joined)) return [...pieces.slice(0, -1), joined];
    }
    return [...pieces, { take: t.take, start: t.start, end: t.end, lineIds: [lines[i].id], cutouts }];
  }, []);
  // More long pauses than a plan has pieces for: lines in order are then joined across them (the cut shortens a pause).
  const near = piecesAcross(MERGE_GAP);
  const pieces = near.length > MAX_PIECES ? piecesAcross(Infinity) : near;
  const cutPieces = pieces.map((p) => withMarkedCut(p, wordsOf.get(p.take), marked.get(p.take)));
  // One word between two lines stays in the video ("free hai | nahi | aaj hi try karo"): then it was added, not cut.
  const plays = (take, { start, end }) => cutPieces.some((p) => p.take === take && p.start <= start && p.end >= end && !p.cutouts.some((c) => c.start <= start && c.end >= end));
  const noted = planLines.map((l, i) => {
    if (l.check?.start === undefined) return l;
    const { start, end, ...check } = l.check;
    const before = planLines[i - 1]; // words between two lines are named once, on the line they follow
    if (before?.take === l.take && before.check?.start === start) return Object.fromEntries(Object.entries(l).filter(([k]) => k !== 'check'));
    return { ...l, check: plays(l.take, { start, end }) ? { ...check, kind: 'added' } : check };
  });
  return { lines: noted, leftOut: leftOut.slice(0, MAX_LEFT_OUT), pieces: cutPieces };
}

/** chooseStory for takes given as transcripts: [{ id, words: [{ text, start, end }], exclude? }] (the app's saved words). */
export function chooseStoryFromTranscripts(lines, takes, tokensOf, opts = {}) {
  return chooseStory(lines, takes.map((take) => ({
    id: take.id,
    exclude: take.exclude ?? [],
    ...(take.marked ? { marked: take.marked } : {}),
    words: take.words.flatMap((w) => {
      const toks = tokensOf(w.text);
      const stop = /[.?!,;।॥]$/.test(String(w.text).trim());
      return toks.map((t, k) => ({ t, s: w.start, e: w.end, ...(stop && k === toks.length - 1 ? { stop: true } : {}) }));
    }),
  })), opts);
}
