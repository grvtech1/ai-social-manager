// Pure: the AI first pass's finder (P1C). Inside kept lines only, it names the words to cut as index ranges of the take's
// words: sound fillers ("umm", "aaa") always; talk fillers ("toh", "matlab") only when loose, alone between pauses; the first
// copy of 1 to 4 words said twice in a row; retake words ("sorry", "dobara"). It never cuts every word of a line, never a
// word with estimated times, and stops at 20% of the take's words. Pauses are only shown, never cut here: the join already
// shortens them by sound (cut.js), with the same rules. No input is changed.
import { isFiller } from '../media/tighten.js';
import { tokensOf } from './tokens.js';
import { MAX_WORD_RANGES, insideLine } from '../content/edit-words.js';

// Each list in the same normalised form as the transcript's words (tokensOf folds spelling variants).
const keys = (list) => new Set(list.map((word) => tokensOf(word).join(' ')));
const SOUND = keys(['um', 'umm', 'uh', 'uhh', 'hmm', 'aa', 'aaa', 'ah', 'eh', 'er', 'erm']); // hinglish-ok: sounds he makes, matched in the transcript
const TALK = keys(['matlab', 'basically', 'actually', 'toh', 'to', 'na', 'haan', 'acha', 'achha', 'accha', 'yaar', 'dekho', 'like', 'so', 'ok', 'okay']); // hinglish-ok: filler words he says, matched in the transcript
const RETAKE = keys(['sorry', 'wait', 'dobara', 'retake', 'phirse']); // hinglish-ok: words he says before saying a line again
// Hindi says these twice on purpose ("dheere dheere", "alag alag"): one of them is never a slip.
const TWICE_ON_PURPOSE = keys(['dheere', 'alag', 'saath', 'baar', 'kya', 'kaun', 'kahan', 'jaldi', 'thoda', 'bahut', 'kabhi', 'sab', 'ek', 'apne', 'chhote', 'bade']); // hinglish-ok: Hindi reduplication
const WHY = Object.freeze({ sound: 'filler', talk: 'filler', retake: 'retake word', repeat: 'said twice' });

export const LOOSE_GAP = 0.25; // s: a talk filler with this much quiet on both sides stands alone
export const REPEAT_WITHIN = 2.5; // s: the second copy starts at most this long after the first ends
export const MAX_CUT_SHARE = 0.2; // the most of the take's words the finder cuts
const MAX_REPEAT = 4;
const EPS = 1e-6;

const keyOf = (word) => tokensOf(word.text).join(' ');
const endsInComma = (word) => /,\s*$/.test(String(word?.text ?? ''));
const r2 = (x) => Math.round(x * 100) / 100;

/** The word indices of each kept line, in order. */
function lineIndices(words, lines) {
  return lines.filter((l) => l.status === 'kept' && l.end > l.start)
    .map((l) => words.flatMap((w, i) => (insideLine(w, l) ? [i] : [])))
    .filter((idx) => idx.length);
}

function isLoose(words, i, firstOfLine) {
  const [prev, word, next] = [words[i - 1], words[i], words[i + 1]];
  const before = firstOfLine || !prev || word.start - prev.end >= LOOSE_GAP - EPS || endsInComma(prev);
  const after = !next || next.start - word.end >= LOOSE_GAP - EPS || endsInComma(word);
  return before && after;
}

function kindOf(words, i, firstOfLine) {
  const key = keyOf(words[i]);
  if (isFiller(words[i].text) || SOUND.has(key)) return 'sound';
  if (RETAKE.has(key)) return 'retake';
  if (TALK.has(key) && isLoose(words, i, firstOfLine)) return 'talk';
  return null;
}

/** How many words starting at idx[k] are said again right after (1 to 4), or 0. */
function repeatAt(words, idx, k) {
  for (let n = Math.min(MAX_REPEAT, Math.floor((idx.length - k) / 2)); n >= 1; n -= 1) {
    const first = idx.slice(k, k + n);
    const a = first.map((i) => keyOf(words[i]));
    const b = idx.slice(k + n, k + 2 * n).map((i) => keyOf(words[i]));
    if (a.some((x) => !x) || a.join('|') !== b.join('|')) continue;
    if (n === 1 && TWICE_ON_PURPOSE.has(a[0])) continue;
    if (words[idx[k + n]].start - words[first.at(-1)].end > REPEAT_WITHIN + EPS) continue;
    return n;
  }
  return 0;
}

function repeatsIn(words, idx) {
  const out = [];
  for (let k = 0; k < idx.length;) {
    const n = repeatAt(words, idx, k);
    if (n) out.push({ firstWord: idx[k], lastWord: idx[k + n - 1], kind: 'repeat', why: WHY.repeat });
    k += n || 1;
  }
  return out;
}

/** One line's cuts; none when they would cut all of it (then he leaves out the sentence himself). */
function lineCuts(words, idx) {
  const singles = idx.flatMap((i, k) => {
    const kind = kindOf(words, i, k === 0);
    return kind ? [{ firstWord: i, lastWord: i, kind, why: WHY[kind] }] : [];
  });
  const usable = [...singles, ...repeatsIn(words, idx)].filter((c) => {
    const span = words.slice(c.firstWord, c.lastWord + 1);
    return !span.some((w) => w.est) && span.at(-1).end > span[0].start;
  });
  const cut = new Set(usable.flatMap((c) => idx.filter((i) => i >= c.firstWord && i <= c.lastWord)));
  return cut.size >= idx.length ? [] : usable;
}

/** Cuts sorted and joined where they overlap or touch, as new objects; a joined cut keeps the first kind and all reasons. */
function mergeCuts(cuts) {
  return [...cuts].sort((a, b) => a.firstWord - b.firstWord || a.lastWord - b.lastWord).reduce((out, c) => {
    const last = out.at(-1);
    if (!last || c.firstWord > last.lastWord + 1) return [...out, { ...c }];
    const why = [...new Set([...last.why.split(', '), c.why])].join(', ');
    return [...out.slice(0, -1), { ...last, lastWord: Math.max(last.lastWord, c.lastWord), why }];
  }, []);
}

/**
 * words: the take's words [{ text, start, end, est? }]; lines: its lines (only `status: 'kept'` ones are read).
 * Returns { cuts: [{ firstWord, lastWord, kind: 'sound'|'talk'|'repeat'|'retake', why }], stopped } where `stopped` says the
 * 20% limit (or the 100-range limit) was reached and later cuts were not made.
 */
export function findCuts(words, lines, { maxShare = MAX_CUT_SHARE, maxRanges = MAX_WORD_RANGES } = {}) {
  const merged = mergeCuts(lineIndices(words, lines).flatMap((idx) => lineCuts(words, idx)));
  const limit = Math.floor(words.length * maxShare);
  const out = [];
  let used = 0;
  for (const c of merged) {
    const n = c.lastWord - c.firstWord + 1;
    if (used + n > limit || out.length >= maxRanges) return { cuts: out, stopped: true };
    out.push(c);
    used += n;
  }
  return { cuts: out, stopped: false };
}

/**
 * The pauses the join will shorten: between two neighbouring kept words (inside kept lines, not cut, measured) with a gap
 * of at least rules.long. rules: one layout of scaledRules() ({ long, keep }); cuts: index ranges already cut.
 * Returns [{ afterWord, seconds, saved }] (seconds rounded to 0.01 s; saved = what the join takes out).
 */
export function findPauses(words, lines, rules, cuts = []) {
  const isCut = (i) => cuts.some((c) => i >= c.firstWord && i <= c.lastWord);
  const kept = new Set(lineIndices(words, lines).flat().filter((i) => !isCut(i) && !words[i].est));
  return words.slice(0, -1).flatMap((w, i) => {
    if (!kept.has(i) || !kept.has(i + 1)) return [];
    const gap = words[i + 1].start - w.end;
    return gap >= rules.long - EPS ? [{ afterWord: i, seconds: r2(gap), saved: r2(gap - rules.keep) }] : [];
  });
}
