// Pure: the AI first pass's finder (P1C). Inside kept lines only, it names the words to cut as index ranges of the take's
// words: sound fillers ("umm", "aaa") always; talk fillers ("toh", "matlab", "aa") and retake words ("sorry", "dobara")
// only when loose, alone between pauses; the first copy of 2 to 4 words said twice in a row, or of one small function
// word ("main main"), never emphasis ("bilkul bilkul"). It never cuts every word of a line, never a word with estimated
// times, and stops at 20% of the words in kept lines. Pauses are only shown, never cut here: the join already shortens
// them by sound (cut.js), with the same rules. No input is changed.
import { isFiller } from '../media/tighten.js';
import { tokensOf } from './tokens.js';
import { MAX_WORD_RANGES, insideLine } from '../content/edit-words.js';

// Each list in the same normalised form as the transcript's words (tokensOf folds spelling variants).
const keys = (list) => new Set(list.map((word) => tokensOf(word).join(' ')));
const SOUND = keys(['um', 'umm', 'uh', 'uhh', 'hmm', 'ah', 'eh', 'er', 'erm']); // hinglish-ok: sounds he makes, matched in the transcript
const LONG_A = /^a{3,}$/; // "aaa", "aaaa": a sound; "aa" alone is the verb "come"
const TALK = keys(['matlab', 'basically', 'actually', 'toh', 'to', 'na', 'haan', 'acha', 'achha', 'accha', 'yaar', 'dekho', 'so', 'ok', 'okay', 'aa']); // hinglish-ok: filler words he says, matched in the transcript
// These answer a question or close a line on purpose ("Kya ye free hai? Haan, ..."; "... hai, ok."): kept there.
const ANSWER = keys(['haan', 'na', 'ok', 'okay', 'dekho']); // hinglish-ok: words that answer or close a line
const RETAKE = keys(['sorry', 'wait', 'dobara', 'retake', 'phirse']); // hinglish-ok: words he says before saying a line again
// One word said twice is a slip only for these small words ("main main"); any other is emphasis ("bilkul bilkul").
const SLIP_WORDS = keys(['main', 'mujhe', 'hum', 'ye', 'yeh', 'wo', 'woh', 'aap', 'tum', 'is', 'us', 'ka', 'ki', 'ke', 'ko', 'se', 'mein', 'par', 'the', 'a', 'i', 'we', 'you', 'it', 'of', 'in']); // hinglish-ok: function words a speaker repeats by mistake
const WHY = Object.freeze({ sound: 'filler', talk: 'filler', retake: 'retake word', repeat: 'said twice' });

export const LOOSE_GAP = 0.25; // s: a talk filler with this much quiet on both sides stands alone
export const REPEAT_WITHIN = 2.5; // s: the second copy starts at most this long after the first ends
export const MAX_CUT_SHARE = 0.2; // the most of the kept lines' words the finder cuts
const MAX_REPEAT = 4;
const EPS = 1e-6;

const keyOf = (word) => tokensOf(word.text).join(' ');
const endsIn = (re) => (word) => re.test(String(word?.text ?? '').trim());
const endsInComma = endsIn(/,$/);
const endsSentence = endsIn(/[.!?]$/);
const endsQuestion = endsIn(/\?$/);
const r2 = (x) => Math.round(x * 100) / 100;

/** The word indices of each kept line, in time order, from one sweep over the lines sorted by start. */
function lineIndices(words, lines) {
  const kept = lines.filter((l) => l.status === 'kept' && l.end > l.start).sort((a, b) => a.start - b.start);
  const out = kept.map(() => []);
  let p = 0;
  words.forEach((w, i) => {
    while (p < kept.length && kept[p].end + EPS < w.start) p += 1;
    if (p < kept.length && insideLine(w, kept[p])) out[p].push(i);
  });
  return out.filter((idx) => idx.length);
}

function isLoose(words, i, firstOfLine) {
  const [prev, word, next] = [words[i - 1], words[i], words[i + 1]];
  const before = firstOfLine || !prev || word.start - prev.end >= LOOSE_GAP - EPS || endsInComma(prev);
  const after = !next || next.start - word.end >= LOOSE_GAP - EPS || endsInComma(word);
  return before && after;
}

/** Whether word idx[k] of a line is a filler or retake word to cut. `answers`: the line follows a question. */
function kindOf(words, idx, k, answers) {
  const i = idx[k];
  const key = keyOf(words[i]);
  if (isFiller(words[i].text) || SOUND.has(key) || LONG_A.test(key)) return 'sound';
  const loose = () => isLoose(words, i, k === 0);
  if (RETAKE.has(key)) return loose() ? 'retake' : null;
  if (!TALK.has(key)) return null;
  if (ANSWER.has(key) && (answers || k === idx.length - 1)) return null;
  return loose() ? 'talk' : null;
}

/** How many words starting at idx[k] are said again right after (1 to 4), or 0. */
function repeatAt(words, idx, k) {
  for (let n = Math.min(MAX_REPEAT, Math.floor((idx.length - k) / 2)); n >= 1; n -= 1) {
    const first = idx.slice(k, k + n);
    const a = first.map((i) => keyOf(words[i]));
    const b = idx.slice(k + n, k + 2 * n).map((i) => keyOf(words[i]));
    if (a.some((x) => !x) || a.join('|') !== b.join('|')) continue;
    if (n === 1 && !SLIP_WORDS.has(a[0])) continue;
    if (endsSentence(words[first.at(-1)])) continue;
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
function lineCuts(words, idx, answers) {
  const singles = [];
  idx.forEach((i, k) => {
    const kind = kindOf(words, idx, k, answers);
    if (kind) singles.push({ firstWord: i, lastWord: i, kind, why: WHY[kind] });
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
  const out = [];
  for (const c of [...cuts].sort((a, b) => a.firstWord - b.firstWord || a.lastWord - b.lastWord)) {
    const last = out.at(-1);
    if (!last || c.firstWord > last.lastWord + 1) {
      out.push({ ...c });
    } else {
      const why = [...new Set([...last.why.split(', '), c.why])].join(', ');
      out[out.length - 1] = { ...last, lastWord: Math.max(last.lastWord, c.lastWord), why };
    }
  }
  return out;
}

/**
 * words: the take's words [{ text, start, end, est? }]; lines: its lines (only `status: 'kept'` ones are read).
 * Returns { cuts: [{ firstWord, lastWord, kind: 'sound'|'talk'|'repeat'|'retake', why }], stopped } where `stopped` says a
 * cut was left out: it did not fit the 20% limit (of the words in kept lines) or the 100-range limit. A cut too big for
 * what is left is skipped and smaller later ones are still made.
 */
export function findCuts(words, lines, { maxShare = MAX_CUT_SHARE, maxRanges = MAX_WORD_RANGES } = {}) {
  const perLine = lineIndices(words, lines);
  const found = perLine.flatMap((idx, n) => lineCuts(words, idx, n > 0 && endsQuestion(words[perLine[n - 1].at(-1)])));
  const limit = Math.floor(perLine.reduce((sum, idx) => sum + idx.length, 0) * maxShare);
  const out = [];
  let used = 0;
  let stopped = false;
  for (const c of mergeCuts(found)) {
    const n = c.lastWord - c.firstWord + 1;
    if (used + n > limit || out.length >= maxRanges) {
      stopped = true;
      continue;
    }
    out.push(c);
    used += n;
  }
  return { cuts: out, stopped };
}

/**
 * The pauses the join will shorten: between two neighbouring kept words (inside kept lines, not cut, measured) with a gap
 * of at least rules.long. rules: one layout of scaledRules() ({ long, keep }); cuts: index ranges already cut.
 * Returns [{ afterWord, seconds, saved }] (seconds rounded to 0.01 s; saved = what the join takes out). A pause between two
 * kept lines is counted as said; the join keeps lines of one take close together as one piece, so it shortens it too.
 */
export function findPauses(words, lines, rules, cuts = []) {
  const isCut = (i) => cuts.some((c) => i >= c.firstWord && i <= c.lastWord);
  const kept = new Set(lineIndices(words, lines).flat().filter((i) => !isCut(i) && !words[i].est));
  const out = [];
  for (let i = 0; i < words.length - 1; i += 1) {
    if (!kept.has(i) || !kept.has(i + 1)) continue;
    const gap = words[i + 1].start - words[i].end;
    if (gap >= rules.long - EPS) out.push({ afterWord: i, seconds: r2(gap), saved: r2(gap - rules.keep) });
  }
  return out;
}
