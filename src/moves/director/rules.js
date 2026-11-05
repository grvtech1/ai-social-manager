// Baseline director (no AI): analyses script scenes + transcript words and proposes move instances.
// Input:  scenes [{text, words:[{text,start,end,idx}]}]
//         transcript [{text,start,end,idx}] — full flat list
// Output: [{move, anchor:{wordIdx, phrase}, params, duration}]
//
// Rules applied (in order):
//   1. Number detection → count-up
//   2. Chapter detection → chapter-dots ("chapter N", "ordinal + chapter")
//   3. Step / ordinal detection → step-card + progress-chip (only when not part of checklist)
//   4. Spoken list detection → checklist (3+ consecutive ordinals)
//   5. Chain connectors (phir / then / uske baad) → workflow-card
//   6. Drop: every count-up's params.to must equal a spoken number (±0) or is dropped with a note.
//   7. Overlap: at most 2 overlays at any given time.
//   8. Spacing: starts at least 0.35 s apart.
//   9. Anchor: never before the spoken word.
//
// Pure module: no Date / Math.random / fetch / @keyframes / animation: / foreignObject.

import { parseHinglish } from '../lib/count-up.js';
import { normaliseWord as sharedNormalise } from '../normalise.js';
import { stripControl } from '../shared/text-safe.js';

// ── Hinglish ordinals → step number ───────────────────────────────────────────
const ORDINAL_WORD = {
  pehla: 1, pehle: 1, pehli: 1, first: 1, // hinglish-ok: Hinglish ordinal words for transcript step detection
  doosra: 2, doosri: 2, dusra: 2, dusri: 2, second: 2,
  teesra: 3, teesri: 3, third: 3,
  chautha: 4, chauthaa: 4, fourth: 4,
  paanchva: 5, paanchwa: 5, fifth: 5,
  chhatha: 6, sixth: 6,
  // L1: ordinals 7–10 (Roman Hinglish variants + Devanagari)
  saatva: 7, saatvan: 7, satva: 7, satvan: 7, seventh: 7,
  // Devanagari 7th: सातवाँ / सातवां
  'सातवाँ': 7, 'सातवां': 7,
  aathva: 8, aathvan: 8, athva: 8, athvan: 8, eighth: 8,
  // Devanagari 8th: आठवाँ / आठवां
  'आठवाँ': 8, 'आठवां': 8,
  nauva: 9, nauvan: 9, navva: 9, ninth: 9,
  // Devanagari 9th: नौवाँ / नौवां
  'नौवाँ': 9, 'नौवां': 9,
  dasva: 10, dasvan: 10, tenth: 10,
  // Devanagari 10th: दसवाँ / दसवां
  'दसवाँ': 10, 'दसवां': 10,
};

// ── chain connectors ───────────────────────────────────────────────────────────
const CHAIN_WORDS = new Set(['phir', 'then', 'baad', 'and']); // hinglish-ok: chain-connector detection tokens for transcript analysis

// ── grid-context keywords (dot-grid trigger) ──────────────────────────────────
// When a spoken number is immediately followed by one of these words, propose
// dot-grid instead of count-up (e.g. "10 skills", "25 agents", "500 users").
// hinglish-ok: narration trigger keywords — parse the speaker's Hinglish/English narration
const GRID_CONTEXT = new Set(['skills', 'agents', 'tools', 'users', 'features']);

// ── constants ─────────────────────────────────────────────────────────────────
const MIN_SPACING = 0.35;
const MAX_OVERLAP = 2;
const DEFAULT_DURATION = 2.5;

// ── utilities ─────────────────────────────────────────────────────────────────

/**
 * Lowercase, strip sentence punctuation but preserve decimal points and commas
 * that are part of numbers (detected as digit-punctuation-digit sequences).
 * M4: uses sharedNormalise as the base so danda/double-danda are always stripped.
 */
const clean = (s) => {
  // Start with the shared normaliser (handles danda, ellipsis, case, leading/trailing punct)
  const base = sharedNormalise(s);
  return base
    .replace(/[,.](?![0-9])/g, '')   // strip commas/dots NOT followed by a digit
    .replace(/(?<![0-9])[,.]/g, ''); // strip commas/dots NOT preceded by a digit
};

/** Index words by their `idx` field for O(1) lookup. */
function indexWords(transcript) {
  const map = new Map();
  for (const w of transcript) map.set(w.idx, w);
  return map;
}

/**
 * Scan consecutive words for a Hinglish number (1 or 2 words).
 * Returns { value, wordIdx, phrase, spanWords } or null.
 */
function findNumber(words, startI) {
  const w0 = words[startI];
  if (!w0) return null;
  const t0 = clean(w0.text);

  // 2-word: "40 hazaar", "1.2 lakh", "dedh lakh", "dhai crore"
  const w1 = words[startI + 1];
  if (w1) {
    const twoWord = `${t0} ${clean(w1.text)}`;
    const v2 = parseHinglish(twoWord);
    if (v2 !== null && isFinite(v2) && v2 > 0) {
      return { value: v2, wordIdx: w0.idx, phrase: twoWord, spanWords: 2 };
    }
  }

  // 1-word: plain digits, comma-separated, Devanagari
  const v1 = parseHinglish(t0);
  if (v1 !== null && isFinite(v1) && v1 > 0) {
    return { value: v1, wordIdx: w0.idx, phrase: t0, spanWords: 1 };
  }

  return null;
}

/** Check if a word is a "step N" pattern (literal "step" keyword only). Returns {step} or null. */
function findLiteralStep(words, startI) {
  const w = words[startI];
  if (!w) return null;
  const t = clean(w.text);

  if (t === 'step') {
    const nw = words[startI + 1];
    if (nw) {
      const n = parseInt(clean(nw.text), 10);
      if (Number.isInteger(n) && n >= 1 && n <= 20) {
        return { step: n, wordIdx: w.idx, phrase: `step ${n}`, usedWords: 2 };
      }
    }
  }
  return null;
}

/** Check if a word is an ordinal. Returns {step, wordIdx, phrase, usedWords} or null. */
function findOrdinal(words, startI) {
  const w = words[startI];
  if (!w) return null;
  const t = clean(w.text);
  const ord = ORDINAL_WORD[t];
  if (ord === undefined) return null;

  const nw = words[startI + 1];
  if (nw && clean(nw.text) === 'step') {
    return { step: ord, wordIdx: w.idx, phrase: `${t} step`, usedWords: 2 };
  }
  return { step: ord, wordIdx: w.idx, phrase: t, usedWords: 1 };
}

/**
 * Detect chapter phrases → chapter-dots.
 * Triggers:
 *   "chapter N"         — literal word "chapter" followed by an integer 1–20
 *   "ordinal + chapter" — e.g. "pehla chapter", "doosra chapter"
 * Returns { current, wordIdx, phrase, usedWords } or null.
 * current/total are NEVER invented — only values spoken in the transcript are used.
 */
function findChapter(words, startI) {
  const w = words[startI];
  if (!w) return null;
  const t = clean(w.text);

  // Pattern 1: "chapter N" — literal "chapter" followed by a pure integer 1–20.
  // Uses parseHinglish so Devanagari digits (e.g. "७") are handled (L2).
  // Rejects ordinal suffixes like "1st" because parseHinglish("1st") → null (M2).
  if (t === 'chapter') {
    const nw = words[startI + 1];
    if (nw) {
      const raw = parseHinglish(clean(nw.text));
      if (raw !== null && Number.isInteger(raw) && raw >= 1 && raw <= 20) {
        const n = raw;
        return { current: n, wordIdx: w.idx, phrase: `chapter ${n}`, usedWords: 2 };
      }
    }
    return null; // "chapter" alone, or followed by a non-integer token — not a chapter trigger
  }

  // Pattern 2: "ordinal + chapter" — e.g. "pehla chapter", "doosra chapter"
  const ord = ORDINAL_WORD[t];
  if (ord !== undefined) {
    const nw = words[startI + 1];
    if (nw && clean(nw.text) === 'chapter') {
      return { current: ord, wordIdx: w.idx, phrase: `${t} chapter`, usedWords: 2 };
    }
  }

  return null;
}

// ── source-attribution detection (tape-label trigger) ────────────────────────

/**
 * Detect source-attribution patterns in the transcript for tape-label.
 * Triggers on:
 *   - "[WORD] ke mutabik" — Hinglish: "X according to"
 *   - "[WORD] ne bataya"  — Hinglish: "X said/explained"
 *   - "according to"      — English
 *   - "source:"           — English attribution marker
 * Returns { wordIdx, phrase, spanWords, lead } or null. `lead` = how many words before the marker belong to the
 * label (the source name and "ke" / "ne").
 * Does NOT fire for plain numbers or step/ordinal narration.
 * hinglish-ok: source-attribution detection tokens parsed from his Hinglish/English narration
 */
function findSourceAttribution(words, startI) {
  const w = words[startI];
  if (!w) return null;
  const t = clean(w.text);

  // Pattern A: "ke mutabik" (Hinglish: "according to") — look for "mutabik" preceded by "ke"
  // We detect "mutabik" itself and also look back for the source name.
  if (t === 'mutabik') { // hinglish-ok: Hinglish source-attribution marker in transcript
    // Anchor on the word before "mutabik" if it is "ke", or on "mutabik" directly.
    const prev = words[startI - 1];
    if (prev && clean(prev.text) === 'ke') { // hinglish-ok: Hinglish preposition in source-attribution pattern
      return { wordIdx: prev.idx, phrase: 'ke mutabik', spanWords: 2, lead: 2 }; // hinglish-ok: Hinglish source-attribution phrase
    }
    return { wordIdx: w.idx, phrase: 'mutabik', spanWords: 1, lead: 1 }; // hinglish-ok: Hinglish source-attribution marker
  }

  // Pattern B: "ne bataya" (Hinglish: "said/explained") — ONLY fire when preceded by "ne".
  // Bare "bataya" (plain past tense: "Maine kal tumhe bataya tha") is NOT a source attribution.
  if (t === 'bataya') { // hinglish-ok: Hinglish past-tense verb in source-attribution pattern
    const prev = words[startI - 1];
    if (prev && clean(prev.text) === 'ne') { // hinglish-ok: Hinglish ergative marker in source-attribution
      return { wordIdx: prev.idx, phrase: 'ne bataya', spanWords: 2, lead: 2 }; // hinglish-ok: Hinglish source-attribution phrase
    }
    return null; // bare "bataya" without "ne" is not a source marker — do not fire
  }

  // Pattern C: "according to" — English attribution marker.
  if (t === 'according') {
    const w1 = words[startI + 1];
    if (w1 && clean(w1.text) === 'to') {
      return { wordIdx: w.idx, phrase: 'according to', spanWords: 2, lead: 0 };
    }
    return null; // "according" alone is not a trigger
  }

  // Pattern D: "source:" with colon only — bare "source" is too common (e.g. "open source").
  // Require the colon so "open source hai" does not trigger.
  if (w.text.toLowerCase().startsWith('source:')) {
    return { wordIdx: w.idx, phrase: 'source', spanWords: 1, lead: 0 };
  }

  return null;
}

// ── countdown detection ───────────────────────────────────────────────────────

const COUNTDOWN_FLIP_LEAD = 5 / 30;       // flip start → new number starts to show (countdown-flip frame 5)
const COUNTDOWN_MIN_FLIP_GAP = 0.3;       // a flip takes 9 frames; two flips cannot overlap
const COUNTDOWN_MIN_FIRST_FLIP = 0.3;     // the first number needs its 9-frame entrance first

/**
 * Detect "countdown N" in the transcript.
 * N must be a plain integer 1–9 spoken immediately after "countdown".
 * Returns { from, wordIdx, phrase, spanWords } or null.
 * "countdown" alone (no following digit) returns null.
 * The from value is NEVER invented — it comes from the spoken word only.
 */
function findCountdown(words, startI) {
  const w = words[startI];
  if (!w) return null;
  if (clean(w.text) !== 'countdown') return null;

  const w1 = words[startI + 1];
  if (!w1) return null;

  const t1 = clean(w1.text);
  // Must be a plain integer 1–9 — no Hinglish multipliers, no ordinals
  const n = parseInt(t1, 10);
  if (!Number.isInteger(n) || n < 1 || n > 9 || String(n) !== t1) return null;

  // If the next words are spoken as n-1, n-2, ... 1, the flips follow those words.
  // The clip starts at the "countdown" word, so times are relative to it.
  // A flip's new number starts to show 5 frames in, so the flip starts 5 frames before the word.
  // Every spoken number of the count (even a partial one) belongs to the countdown: spanWords covers them so
  // the caller can keep the number pass from proposing a count-up for the same digits.
  const flipTimes = [];
  let lastRel = null;
  let matched = 0;
  for (let k = 1; k < n; k += 1) {
    const wk = words[startI + 1 + k];
    if (!wk || clean(wk.text) !== String(n - k)) break;
    matched += 1;
    flipTimes.push(Math.round((wk.start - w.start - COUNTDOWN_FLIP_LEAD) * 1000) / 1000);
    lastRel = wk.start - w.start;
  }
  const spoken = n > 1 && matched === n - 1
    && flipTimes[0] >= COUNTDOWN_MIN_FIRST_FLIP
    && flipTimes.every((ft, i) => i === 0 || ft - flipTimes[i - 1] >= COUNTDOWN_MIN_FLIP_GAP);

  return {
    from: n,
    wordIdx: w.idx,
    phrase: 'countdown',
    spanWords: 2 + matched,
    flipTimes: spoken ? flipTimes : null,
    lastRel: spoken ? lastRel : null,
  };
}

// ── comment-cta detection ─────────────────────────────────────────────────────

/**
 * Detect "comment karo KEYWORD" or "comment mein KEYWORD likho" patterns.
 * Returns { keyword, wordIdx, phrase, spanWords } or null.
 * keyword is taken from the original (unclean) word text to preserve case.
 */
function findCommentCta(words, startI) {
  const w = words[startI];
  if (!w) return null;
  if (clean(w.text) !== 'comment') return null;

  const w1 = words[startI + 1];
  if (!w1) return null;
  const t1 = clean(w1.text);

  // Pattern A: "comment karo KEYWORD"
  if (t1 === 'karo') { // hinglish-ok: the director parses his Hinglish narration
    const w2 = words[startI + 2];
    if (!w2) return null;
    return {
      keyword: w2.text,   // preserve original case
      wordIdx: w.idx,
      phrase:  'comment',
      spanWords: 3,
    };
  }

  // Pattern B: "comment mein KEYWORD likho"
  if (t1 === 'mein') {
    const w2 = words[startI + 2];
    const w3 = words[startI + 3];
    if (!w2 || !w3) return null;
    if (clean(w3.text) !== 'likho') return null; // hinglish-ok: the director parses his Hinglish narration
    return {
      keyword: w2.text,   // preserve original case
      wordIdx: w.idx,
      phrase:  'comment',
      spanWords: 4,
    };
  }

  return null;
}

// ── attributed line for the tape-label (verbatim, whole words, never paraphrased) ──
/**
 * The label is the sourced line: the words from the source name (before "ke mutabik" / "ne bataya")
 * on, as many whole words as fit in `maxLen` characters. Words are the narration words verbatim
 * (control characters removed). Returns null when not even the first word fits.
 */
function attributedLine(words, startI, maxLen) {
  let line = '';
  for (let i = Math.max(0, startI); i < words.length; i += 1) {
    const word = stripControl(words[i].text).trim();
    if (!word) continue;
    const next = line ? `${line} ${word}` : word;
    if (next.length > maxLen) break;
    line = next;
  }
  // A sentence-end mark at the cut looks wrong on a label; only that mark goes, the words stay verbatim.
  line = line.replace(/[\s,;.]+$/, '');
  return line || null;
}

// ── main proposal builder ─────────────────────────────────────────────────────

/**
 * Propose move instances from scenes + transcript.
 * @param {Array<{text:string,words:Array<{text,start,end,idx}>}>} scenes
 * @param {Array<{text,start,end,idx}>} transcript
 * @returns {Array<{move,anchor,params,duration}>}
 */
/**
 * Pass-5 fill-totals: returns a NEW array with NEW proposal objects whose totals are
 * filled from the maximum seen in this script. Does not mutate any input object.
 * Exported for unit testing (mutation proof via Object.freeze in tests).
 * @param {Array<{move,anchor,params,duration}>} proposals
 * @returns {Array<{move,anchor,params,duration}>}
 */
export function _fillTotals(proposals) {
  const stepCards = proposals.filter((p) => p.move === 'step-card');
  const maxStep = stepCards.length > 1
    ? Math.max(...stepCards.map((p) => p.params.step))
    : null;

  const chapterDots = proposals.filter((p) => p.move === 'chapter-dots');
  const maxChapter = chapterDots.length > 1
    ? Math.max(...chapterDots.map((p) => p.params.current))
    : null;

  return proposals.map((p) => {
    if ((p.move === 'step-card' || p.move === 'progress-chip') && maxStep !== null) {
      return { ...p, params: { ...p.params, total: maxStep } };
    }
    if (p.move === 'chapter-dots' && maxChapter !== null) {
      return { ...p, params: { ...p.params, total: maxChapter } };
    }
    return p;
  });
}

// ── Beat threshold for kinetic-word detection ────────────────────────────────
// Words whose spoken duration is strictly less than this value are "beat words".
const BEAT_MAX_DURATION = 0.3; // seconds

// Words that carry semantic meaning handled by other director passes — these break a beat run.
// Numbers are checked with parseHinglish. Ordinals via ORDINAL_WORD. These words here are
// structural connectors and keywords that belong to other move triggers.
const BEAT_STOP_WORDS = new Set([
  'phir', 'then', 'baad', 'uske', // hinglish-ok: chain connectors (workflow-card)
  'step', 'chapter',               // literal step/chapter keywords
  'karo', 'likho', // hinglish-ok: Hinglish action verbs used as beat-run stop-word tokens for transcript analysis
]);

/**
 * True when a word should break a kinetic-word beat run.
 * Breaks on: numbers (parseHinglish non-null), ordinals, structural connectors,
 * and step/chapter keywords — all of which are handled by other director passes.
 */
function _isBeatStopWord(w) {
  const t = clean(w.text);
  if (BEAT_STOP_WORDS.has(t)) return true;
  if (ORDINAL_WORD[t] !== undefined) return true;
  const parsed = parseHinglish(t);
  if (parsed !== null && isFinite(parsed)) return true;
  return false;
}

export function proposeInstances(scenes, transcript) {
  const wordMap = indexWords(transcript);
  let proposals = [];

  // ── pass 0: kinetic-word — beat-synced short words (< 0.3 s each) ────────────
  // Scans each scene for consecutive words where (word.end - word.start) < 0.3 s
  // AND the word is not a number, ordinal, connector, or step keyword.
  // A run of ≥ 2 such pure-content beat words becomes ONE kinetic-word instance.
  // These are emphatic beat-synced single-word cuts, not regular conversational pacing.
  for (const scene of scenes) {
    const sw = scene.words ?? [];
    let runWords = [];

    const flushBeatRun = () => {
      if (runWords.length >= 2) {
        const firstWord   = runWords[0];
        const lastWord    = runWords[runWords.length - 1];
        const clipDur     = lastWord.end - firstWord.start;
        const wordParams  = runWords.map((w) => ({ text: w.text, isAccent: false })); // hinglish-ok: beat-word text from transcript, not UI label
        const timesParams = runWords.map((w) => ({
          start:    w.start - firstWord.start,
          duration: Math.max(w.end - w.start, 0.05), // guard against zero-length tokens
        }));
        proposals.push({
          move:   'kinetic-word',
          anchor: { wordIdx: firstWord.idx, phrase: firstWord.text },
          params: { words: wordParams, wordTimes: timesParams },
          duration: clipDur,
        });
      }
      runWords = [];
    };

    for (let i = 0; i < sw.length; i++) {
      const w = sw[i];
      // Stop words break the beat run regardless of duration.
      if (_isBeatStopWord(w)) { flushBeatRun(); continue; }
      // Round to nearest millisecond to avoid floating-point edge cases (e.g. 1.9-1.6 = 0.2999…).
      // The spec threshold is < 0.3 s; rounding at 1 ms preserves that boundary cleanly.
      const wdur = Math.round((w.end - w.start) * 1000) / 1000;
      if (wdur < BEAT_MAX_DURATION) {
        runWords.push(w);
      } else {
        flushBeatRun();
      }
    }
    flushBeatRun(); // flush any trailing run
  }

  // ── pass 1: detect ordinal groups for checklist (before step detection) ──────
  const ordinalGroups = collectOrdinalGroups(scenes);
  // Record which word indices are part of a 3+ ordinal sequence (checklist candidate)
  // so we can skip step-card generation for those ordinals.
  const checklistOrdinalIdxs = new Set();
  for (const group of ordinalGroups) {
    if (group.items.length >= 3) {
      for (const idx of group.ordinalIdxs) checklistOrdinalIdxs.add(idx);
    }
  }

  // ── pass 1b: comment-cta detection ──────────────────────────────────────────
  for (const scene of scenes) {
    const sw = scene.words ?? [];
    for (let i = 0; i < sw.length; i += 1) {
      const ctaHit = findCommentCta(sw, i);
      if (ctaHit) {
        proposals.push({
          move: 'comment-cta',
          anchor: { wordIdx: ctaHit.wordIdx, phrase: ctaHit.phrase },
          params: { keyword: ctaHit.keyword },
          duration: DEFAULT_DURATION,
        });
        i += ctaHit.spanWords - 1;
      }
    }
  }

  // ── pass 1c: apple-toggles ("[label] ON karo" × 2+) ─────────────────────────
  // Spec: "Use: security tips ('2FA ON', 'Auto-update ON'), checklists, 'settings I changed'".
  // A sequence of 2+ "[spoken label(s)] ON karo" patterns in the same scene triggers a
  // settings-toggle card. Rows come from spoken labels; ticks come from ON word start times.
  //
  // hinglish-ok: "ON karo" detection — this Hinglish phrase is what triggers the director to
  // propose a settings toggle card; we parse narration tokens, not write on-screen UI text.
  const _AT_SWITCH_DUR = 0.2;  // 6 frames at 30 fps
  const _AT_EXIT_DUR   = 0.2;  // spec: 0.2 s exit fade
  const _AT_MAX_ROWS   = 5;    // spec: 2-5 rows per card
  const _AT_MAX_SPAN   = 8.5;  // s from the first label to the last ON: keeps a card under the 10 s render cap
  const _AT_GAP_BEFORE_NEXT = 0.05; // s between one card's end and the next card's start

  // hinglish-ok: Hinglish connector/filler tokens that must be skipped when collecting
  // the label words before "ON karo" — prevents "pehle 2FA", "notifications bhi", etc.
  // Every ordinal the director knows (pehla, doosra, second, ...) and attribution words ("ke mutabik", "ne bataya")
  // are skipped too.
  const _AT_FILLERS = new Set([
    'bhi', 'phir', 'aur', 'toh', 'sabse', 'ya', 'ab', // hinglish-ok: filler words dropped from toggle labels parsed from his narration
    'ke', 'mutabik', 'ne', 'bataya', // hinglish-ok: attribution words dropped from toggle labels parsed from his narration
    ...Object.keys(ORDINAL_WORD),
  ]);
  const _AT_SENTENCE_END = /[.!?।]$/; // a word that ends a sentence belongs to the previous sentence

  for (const scene of scenes) {
    const sw = scene.words ?? [];
    const _atHits = [];   // { label, onStart, anchorWordIdx }

    for (let i = 0; i < sw.length; i++) {
      if (clean(sw[i].text) !== 'on') continue;
      const nextW = sw[i + 1];
      if (!nextW || clean(nextW.text) !== 'karo') continue; // hinglish-ok: Hinglish action word matched from narration

      // Collect label: 1–2 words BEFORE "ON" (stop at "on" or "karo" from prior pattern),
      // skipping Hinglish filler/connector tokens so they never land on the card.
      let anchorWordJ = i;      // actual word-array index of the first collected label word
      const labelWords = [];
      for (let j = i - 1; j >= Math.max(0, i - 2); j--) {
        const tw = clean(sw[j].text);
        if (tw === 'karo' || tw === 'on') break;        // hinglish-ok: stop tokens in narration parsing
        if (_AT_SENTENCE_END.test(sw[j].text)) break;   // previous sentence: not part of this label
        if (_AT_FILLERS.has(tw)) continue;              // hinglish-ok: skip Hinglish connector/filler
        labelWords.unshift(sw[j].text);                 // preserve original case
        anchorWordJ = j;                                // track first (leftmost) label word
      }

      if (labelWords.length > 0) {
        const label = labelWords.join(' ');
        if (label.length >= 1 && label.length <= 28) {
          const anchorWordIdx = sw[anchorWordJ]?.idx ?? sw[i].idx;
          _atHits.push({ label, onStart: sw[i].start, anchorWordIdx, anchorStart: sw[anchorWordJ]?.start ?? sw[i].start });
        }
      }
      i += 1; // hinglish-ok: skip the word after "ON" in his narration
    }

    // A card holds 2-5 rows and must fit the 10 s render cap: start a new card at 5 rows, or when the span from the
    // first label to this ON would pass 8.5 s. Spoken order and text are kept; a lone leftover item is dropped.
    const _atGroups = [];
    for (const hit of _atHits) {
      const cur = _atGroups[_atGroups.length - 1];
      if (cur && cur.length < _AT_MAX_ROWS && hit.onStart - cur[0].anchorStart <= _AT_MAX_SPAN) cur.push(hit);
      else _atGroups.push([hit]);
    }
    const _atCards = _atGroups.filter((g) => g.length >= 2);

    _atCards.forEach((grp, k) => {
      const anchorIdx   = grp[0].anchorWordIdx;
      const anchorStart = grp[0].anchorStart;
      const rows  = grp.map((h) => h.label);
      const ticks = grp.map((h) => Math.max(0, h.onStart - anchorStart));
      const lastOnStart = grp[grp.length - 1].onStart;
      // + 0.5 hold + EXIT_DUR so the hold window is exactly 0.5 s before the exit starts.
      let dur = Math.max(3.0, lastOnStart - anchorStart + _AT_SWITCH_DUR + 0.5 + _AT_EXIT_DUR);
      // Two cards from one run share the card zone: end this one before the next one starts (shorter hold).
      const next = _atCards[k + 1];
      if (next) dur = Math.min(dur, next[0].anchorStart - anchorStart - _AT_GAP_BEFORE_NEXT);

      proposals.push({
        move:   'apple-toggles',
        anchor: { wordIdx: anchorIdx, phrase: rows[0] },
        params: { rows, ticks },
        duration: dur,
      });
    });
  }

  // ── pass 1c: countdown-flip detection ("countdown N") ────────────────────────
  // "countdown" followed immediately by an integer 1–9 → countdown-flip with from=N.
  // The number is taken from the spoken word; never invented.
  // Duration: at least 2.5 s to allow entrance + flips + hold + exit.
  const countdownWords = new Set();   // word idx values used by a countdown; the number pass (pass 2) skips them
  for (const scene of scenes) {
    const sw = scene.words ?? [];
    for (let i = 0; i < sw.length; i += 1) {
      const cdHit = findCountdown(sw, i);
      if (cdHit) {
        for (let k = 0; k < cdHit.spanWords; k += 1) countdownWords.add(sw[i + k].idx);
        // Spoken "countdown 3 2 1": flips follow the spoken words and the clip ends 1 s after the last one
        // (0.8 s hold + 0.2 s exit). Otherwise: even spacing inside a clip that scales with the count.
        const dur = cdHit.flipTimes
          ? Math.max(2.5, cdHit.lastRel + 1.0)
          : Math.max(2.5, cdHit.from * 0.8 + 1.5);
        proposals.push({
          move: 'countdown-flip',
          anchor: { wordIdx: cdHit.wordIdx, phrase: cdHit.phrase },
          params: cdHit.flipTimes ? { from: cdHit.from, flipTimes: cdHit.flipTimes } : { from: cdHit.from },
          duration: dur,
        });
        i += cdHit.spanWords - 1;
      }
    }
  }

  // ── pass 2: numbers and steps (scene-by-scene for context) ─────────────────
  for (const scene of scenes) {
    const sw = scene.words ?? [];

    for (let i = 0; i < sw.length; i += 1) {
      if (countdownWords.has(sw[i].idx)) continue;   // counted by countdown-flip: no count-up for the same digit
      // Number detection
      const numHit = findNumber(sw, i);
      if (numHit) {
        // Dot-grid: number immediately followed by a grid-context keyword
        // (e.g. "10 skills", "25 agents") → propose dot-grid instead of count-up.
        const nextIdx = i + numHit.spanWords;
        const nextW   = sw[nextIdx];
        // Only trigger dot-grid when the value fits in the visible grid (≤500 dots).
        // Larger numbers (e.g. "50 hazaar users") are better served by count-up.
        const isDotGrid = nextW && GRID_CONTEXT.has(clean(nextW.text)) && numHit.value <= 500;
        if (isDotGrid) {
          proposals.push({
            move:   'dot-grid',
            anchor: { wordIdx: numHit.wordIdx, phrase: numHit.phrase },
            params: { value: numHit.value },
            duration: DEFAULT_DURATION,
            _spokenValue: numHit.value,
          });
        } else {
          proposals.push({
            move:   'count-up',
            anchor: { wordIdx: numHit.wordIdx, phrase: numHit.phrase },
            params: { to: numHit.value },
            duration: DEFAULT_DURATION,
            _spokenValue: numHit.value,
          });
        }
        i += numHit.spanWords - 1;
        continue;
      }

      // Chapter detection: "chapter N" or "ordinal + chapter" → chapter-dots.
      // Runs before step/ordinal detection so "pehla chapter" → chapter-dots,
      // not step-card. total starts equal to current; pass 5 fills in the max.
      const chapterHit = findChapter(sw, i);
      if (chapterHit) {
        proposals.push({
          move: 'chapter-dots',
          anchor: { wordIdx: chapterHit.wordIdx, phrase: chapterHit.phrase },
          params: { current: chapterHit.current, total: chapterHit.current },
          duration: DEFAULT_DURATION,
          _chapter: chapterHit.current,
        });
        i += chapterHit.usedWords - 1;
        continue;
      }

      // Literal step detection: "step 2", "step 1" etc.
      const stepHit = findLiteralStep(sw, i);
      if (stepHit) {
        proposals.push({
          move: 'step-card',
          anchor: { wordIdx: stepHit.wordIdx, phrase: stepHit.phrase },
          params: { step: stepHit.step, total: null, label: '' },
          duration: DEFAULT_DURATION,
        });
        proposals.push({
          move: 'progress-chip',
          anchor: { wordIdx: stepHit.wordIdx, phrase: stepHit.phrase },
          params: { current: stepHit.step, total: stepHit.step, label: 'Step' },
          duration: DEFAULT_DURATION,
        });
        i += stepHit.usedWords - 1;
        continue;
      }

      // Ordinal detection: "pehla", "doosra" etc. — only when not part of a checklist
      const ordHit = findOrdinal(sw, i);
      if (ordHit && !checklistOrdinalIdxs.has(ordHit.wordIdx)) {
        proposals.push({
          move: 'step-card',
          anchor: { wordIdx: ordHit.wordIdx, phrase: ordHit.phrase },
          params: { step: ordHit.step, total: null, label: '' },
          duration: DEFAULT_DURATION,
        });
        proposals.push({
          move: 'progress-chip',
          anchor: { wordIdx: ordHit.wordIdx, phrase: ordHit.phrase },
          params: { current: ordHit.step, total: ordHit.step, label: 'Step' },
          duration: DEFAULT_DURATION,
        });
        i += ordHit.usedWords - 1;
      }
    }
  }

  // ── pass 3: checklist proposals ───────────────────────────────────────────
  for (const group of ordinalGroups) {
    if (group.items.length >= 2) {
      proposals.push({
        move: 'checklist',
        anchor: { wordIdx: group.anchorIdx, phrase: group.phrase },
        params: { items: group.items },
        duration: Math.max(2.5, group.items.length * 0.9),
      });
    }
  }

  // ── pass 4: workflow-card (chain connectors) ──────────────────────────────
  const chains = detectChains(transcript);
  for (const chain of chains) {
    if (chain.steps.length >= 2) {
      proposals.push({
        move: 'workflow-card',
        anchor: { wordIdx: chain.anchorIdx, phrase: chain.phrase },
        params: { steps: chain.steps },
        duration: Math.max(2.5, chain.steps.length * 0.7),
      });
    }
  }

  // ── pass 4b: info-card (tool/feature + "ek" + description) ─────────────────
  // Pattern: "[TOOL NAME (1–2 words)] ek [DESCRIPTION words] hai"
  // Fires ONLY on the "ek" copula marker — never for plain numbers or ordinals.
  for (const scene of scenes) {
    const sw = scene.words ?? [];
    for (let i = 0; i < sw.length; i += 1) {
      if (clean(sw[i].text) !== 'ek') continue;

      // Look back 1–2 words for the tool name (not a number, not an ordinal, not a stop word)
      const BACK_STOP = new Set(['hai', 'hain', 'tha', 'aur', 'phir', 'step', 'chapter', 'mein', 'ka', 'ki', 'ke', 'se', 'ko']); // hinglish-ok: the director parses his Hinglish narration
      const toolWords = [];
      for (let j = i - 1; j >= Math.max(0, i - 2); j -= 1) {
        const tw = clean(sw[j].text);
        if (BACK_STOP.has(tw)) break;
        const numVal = parseHinglish(tw);
        if (numVal !== null && isFinite(numVal)) break; // preceded by a number → skip
        if (ORDINAL_WORD[tw] !== undefined) break;      // preceded by ordinal → skip
        toolWords.unshift(sw[j].text);
      }
      if (toolWords.length === 0) continue;

      // Look forward for description words until "hai" / "hain" / "tha" or end
      const DESC_STOP = new Set(['hai', 'hain', 'tha', 'ho', 'the']); // hinglish-ok: the director parses his Hinglish narration
      const descWords = [];
      for (let j = i + 1; j < Math.min(i + 8, sw.length); j += 1) {
        const tw = clean(sw[j].text);
        if (DESC_STOP.has(tw)) break;
        descWords.push(sw[j].text);
      }
      if (descWords.length === 0) continue;

      const headline   = toolWords.join(' ');
      const bulletText = descWords.join(' ');
      // Anchor at the first word of the tool name
      const anchorIdx  = sw[i - toolWords.length] ? sw[i - toolWords.length].idx : sw[i].idx;

      proposals.push({
        move:   'info-card',
        anchor: { wordIdx: anchorIdx, phrase: headline },
        params: { headline, bullets: [bulletText] },
        duration: DEFAULT_DURATION,
      });
    }
  }

  // ── pass 4c: code-card (trigger word "code" in scene) ───────────────────────
  // Fires when a scene word normalises to "code". Does NOT fire for plain number
  // narration (those scenes lack the word "code"). Duration >= 2.0 s.
  for (const scene of scenes) {
    const sw = scene.words ?? [];
    for (let i = 0; i < sw.length; i += 1) {
      if (clean(sw[i].text) !== 'code') continue;
      proposals.push({
        move: 'code-card',
        anchor: { wordIdx: sw[i].idx, phrase: 'code' },
        params: { lines: ['# code demo'], language: 'text' },
        duration: Math.max(2.5, DEFAULT_DURATION),
      });
      break; // one code-card per scene
    }
  }

  // ── pass 4d: tape-label (source-attribution detection) ──────────────────────
  // Fires when the transcript contains a source-attribution marker:
  //   - Hinglish: "X ke mutabik" (X according to), "X ne bataya" (X said)
  //   - English:  "according to X:", "source: X", "X says:"
  // text is taken verbatim from the spoken transcript (never invented).
  // Duration >= 2.0 s to allow entrance + sway hold + exit.
  // Does NOT fire for plain numbers or step narration (other passes handle those).
  for (const scene of scenes) {
    const sw = scene.words ?? [];
    for (let i = 0; i < sw.length; i += 1) {
      const hit = findSourceAttribution(sw, i);
      if (hit) {
        // text is the attributed line from the transcript words, starting at the source name
        // (spec: 1-40 chars, spoken or sourced line, never invented, cut on a word boundary).
        const labelText = attributedLine(sw, i - hit.lead, 40);
        if (!labelText) continue; // first word alone is longer than 40 characters: no label
        proposals.push({
          move:   'tape-label',
          anchor: { wordIdx: hit.wordIdx, phrase: hit.phrase },
          params: { text: labelText },
          place:  { zone: 'lower', layer: 'above' },
          duration: Math.max(2.5, DEFAULT_DURATION),
        });
        i += hit.spanWords - 1;
        break; // one tape-label per scene
      }
    }
  }

  // ── pass 4d: huge-strike — "galat WORD" triggers a myth-bust huge strikethrough ─
  // hinglish-ok: "galat" = wrong/incorrect — the director parses his Hinglish narration
  for (const scene of scenes) {
    const sw = scene.words ?? [];
    for (let i = 0; i < sw.length; i += 1) {
      if (clean(sw[i].text) !== 'galat') continue;
      const w1 = sw[i + 1];
      if (!w1) continue;
      // "galat hai" / "galat nahi": the next word is a verb, not the thing being struck out
      const HS_SKIP = new Set(['hai', 'hain', 'hota', 'hoti', 'ho', 'tha', 'thi', 'the', 'nahi', 'nahin', 'bilkul', 'to', 'toh', 'bhi', 'se', 'ka', 'ki', 'ke', 'ko', 'me', 'mein']); // hinglish-ok: the director parses his Hinglish narration
      if (HS_SKIP.has(clean(w1.text))) continue;
      const wordUpper = w1.text.toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (!wordUpper || wordUpper.length < 1 || wordUpper.length > 10) continue;
      proposals.push({
        move:   'huge-strike',
        anchor: { wordIdx: sw[i].idx, phrase: 'galat' },
        params: { text: wordUpper },
        duration: DEFAULT_DURATION,
      });
      i += 1; // consumed "galat" + WORD
    }
  }

  // ── pass 5: fill totals for progress-chip / step-card / chapter-dots ────────
  // Uses _fillTotals (immutable map) — returns a new array with new objects.
  proposals = _fillTotals(proposals);

  // ── pass 6: drop rule ─────────────────────────────────────────────────────
  const kept = proposals.filter((inst) => checkDropRule(inst, transcript).keep);

  // ── pass 7: sort by anchor word start time ────────────────────────────────
  kept.sort((a, b) => {
    const ta = wordMap.get(a.anchor.wordIdx)?.start ?? 0;
    const tb = wordMap.get(b.anchor.wordIdx)?.start ?? 0;
    return ta - tb;
  });

  // ── pass 8: spacing rule — 0.35 s minimum between starts ──────────────────
  const spaced = enforceSpacing(kept, wordMap, MIN_SPACING);

  // ── pass 9: overlap rule — at most MAX_OVERLAP simultaneous ──────────────
  return enforceOverlap(spaced, wordMap, MAX_OVERLAP, DEFAULT_DURATION);
}

// ── drop rule ─────────────────────────────────────────────────────────────────

/**
 * Check the drop rule for a single instance.
 * For count-up: params.to must match _spokenValue or a nearby spoken number.
 * For other moves: always keep.
 */
export function checkDropRule(inst, transcript) {
  if (inst.move !== 'count-up') return { keep: true, note: null };

  if (inst._spokenValue !== undefined) {
    if (inst.params.to === inst._spokenValue) return { keep: true, note: null };
    return {
      keep: false,
      note: `count-up dropped: params.to=${inst.params.to} does not match spoken value ${inst._spokenValue}`,
    };
  }

  // External instance: scan ±3 words around anchor for the spoken number.
  const anchorWord = transcript.find((w) => w.idx === inst.anchor.wordIdx);
  if (!anchorWord) return { keep: false, note: 'count-up dropped: anchor word not found in transcript' };

  const anchorI = transcript.indexOf(anchorWord);
  const window = transcript.slice(Math.max(0, anchorI - 1), anchorI + 4);
  for (let j = 0; j < window.length; j += 1) {
    const single = parseHinglish(clean(window[j].text));
    if (single !== null && Math.abs(single - inst.params.to) < 1) return { keep: true, note: null };
    if (j + 1 < window.length) {
      const pair = `${clean(window[j].text)} ${clean(window[j + 1].text)}`;
      const v = parseHinglish(pair);
      if (v !== null && Math.abs(v - inst.params.to) < 1) return { keep: true, note: null };
    }
  }

  return {
    keep: false,
    note: `count-up dropped: params.to=${inst.params.to} not found near anchor idx=${inst.anchor.wordIdx}`,
  };
}

// ── spacing enforcement ───────────────────────────────────────────────────────

function enforceSpacing(sorted, wordMap, minGap) {
  const out = [];
  let lastStart = -Infinity;
  let lastWordIdx = null;
  for (const inst of sorted) {
    const start = wordMap.get(inst.anchor.wordIdx)?.start ?? 0;
    // Co-anchored moves (same word, different types) share a timing slot:
    // they both pass if the first one passed, regardless of the gap.
    const coAnchored = inst.anchor.wordIdx === lastWordIdx;
    if (coAnchored || start - lastStart >= minGap - 0.001) {
      out.push(inst);
      if (!coAnchored) {
        lastStart = start;
        lastWordIdx = inst.anchor.wordIdx;
      }
    }
  }
  return out;
}

// ── overlap enforcement ───────────────────────────────────────────────────────

function enforceOverlap(sorted, wordMap, maxOverlap, defaultDur) {
  const out = [];
  for (const inst of sorted) {
    const start = wordMap.get(inst.anchor.wordIdx)?.start ?? 0;
    const dur = inst.duration ?? defaultDur;
    const end = start + dur;
    // Count distinct timing anchors (wordIdx) currently overlapping — co-anchored
    // moves (step-card + progress-chip at same word) count as one overlay slot.
    const activeIdxs = new Set();
    for (const prev of out) {
      const ps = wordMap.get(prev.anchor.wordIdx)?.start ?? 0;
      const pe = ps + (prev.duration ?? defaultDur);
      if (start < pe && end > ps) activeIdxs.add(prev.anchor.wordIdx);
    }
    if (activeIdxs.size < maxOverlap) out.push(inst);
  }
  return out;
}

// ── helper: collect ordinal groups for checklist ─────────────────────────────

function collectOrdinalGroups(scenes) {
  const groups = [];

  for (const scene of scenes) {
    const sw = scene.words ?? [];
    let currentGroup = null;

    for (let i = 0; i < sw.length; i += 1) {
      const t = clean(sw[i].text);
      const ord = ORDINAL_WORD[t];
      if (ord === undefined) continue;

      // Collect item label: next 1-3 non-ordinal, non-stop content words
      const stopWords = new Set(['step', 'hai', 'hain', 'tha', 'thi', 'the', 'aur', 'phir', 'then']); // hinglish-ok: Hinglish stop-words for ordinal item-label extraction
      const itemWords = [];
      for (let j = i + 1; j < Math.min(i + 4, sw.length); j += 1) {
        const tw = clean(sw[j].text);
        if (stopWords.has(tw) || ORDINAL_WORD[tw] !== undefined) break;
        itemWords.push(sw[j].text);
      }
      const itemLabel = itemWords.length > 0 ? itemWords.slice(0, 2).join(' ') : sw[i].text;

      if (!currentGroup || ord !== currentGroup.lastOrd + 1) {
        if (currentGroup && currentGroup.items.length >= 2) {
          groups.push(currentGroup);
        }
        if (ord === 1) {
          currentGroup = {
            anchorIdx: sw[i].idx,
            phrase: t,
            items: [itemLabel],
            ordinalIdxs: [sw[i].idx],
            lastOrd: 1,
          };
        } else {
          currentGroup = null;
        }
      } else {
        currentGroup.items.push(itemLabel);
        currentGroup.ordinalIdxs.push(sw[i].idx);
        currentGroup.lastOrd = ord;
      }
    }

    // End of scene: flush any group
    if (currentGroup && currentGroup.items.length >= 2 && !groups.includes(currentGroup)) {
      groups.push(currentGroup);
    }
  }

  return groups;
}

// ── helper: detect chains for workflow-card ───────────────────────────────────

function detectChains(transcript) {
  const chains = [];
  let currentChain = null;
  let lastConnectorI = -1;

  for (let i = 0; i < transcript.length; i += 1) {
    const w = transcript[i];
    const t = clean(w.text);

    if (t === 'phir' || t === 'then') { // hinglish-ok: transcript analysis token
      if (!currentChain) {
        // Look back for the phrase before "phir" (the first step label)
        const prevWords = transcript.slice(Math.max(0, i - 3), i);
        const firstStep = prevWords
          .filter((pw) => !CHAIN_WORDS.has(clean(pw.text)))
          .slice(-2)
          .map((pw) => pw.text)
          .join(' ');
        // Anchor at the first "phir" connector
        currentChain = {
          anchorIdx: w.idx,
          phrase: `phir`, // hinglish-ok: anchor phrase label for chain-connector move
          steps: [firstStep || prevWords.map((pw) => pw.text).join(' ') || ''],
        };
        lastConnectorI = i;
      } else {
        lastConnectorI = i;
      }

      // Collect the step after "phir"
      const afterWords = transcript.slice(i + 1, i + 4).filter((aw) => {
        const at = clean(aw.text);
        return !CHAIN_WORDS.has(at) && at !== 'bhi' && at !== 'se';
      });
      if (afterWords.length > 0) {
        const stepLabel = afterWords.slice(0, 2).map((aw) => aw.text).join(' ');
        if (!currentChain.steps.includes(stepLabel)) {
          currentChain.steps.push(stepLabel);
        }
      }
    } else if (t === 'uske' && transcript[i + 1] && clean(transcript[i + 1].text) === 'baad') {
      if (!currentChain) {
        const prevWords = transcript.slice(Math.max(0, i - 3), i);
        const firstStep = prevWords
          .filter((pw) => !CHAIN_WORDS.has(clean(pw.text)))
          .slice(-2)
          .map((pw) => pw.text)
          .join(' ');
        currentChain = {
          anchorIdx: w.idx,
          phrase: 'uske baad', // hinglish-ok: anchor phrase label for chain-connector move
          steps: [firstStep || ''],
        };
      }
      lastConnectorI = i;

      const afterI = i + 2;
      const afterWords = transcript.slice(afterI, afterI + 3).filter((aw) => {
        const at = clean(aw.text);
        return !CHAIN_WORDS.has(at);
      });
      if (afterWords.length > 0) {
        const stepLabel = afterWords.slice(0, 2).map((aw) => aw.text).join(' ');
        if (!currentChain.steps.includes(stepLabel)) {
          currentChain.steps.push(stepLabel);
        }
      }
      i += 1;
    } else if (currentChain && !CHAIN_WORDS.has(t) && t !== 'uske') {
      // End the chain after 5+ non-connector words since the last connector
      if (lastConnectorI >= 0 && i - lastConnectorI > 5) {
        if (currentChain.steps.length >= 2) chains.push(currentChain);
        currentChain = null;
        lastConnectorI = -1;
      }
    }
  }

  if (currentChain && currentChain.steps.length >= 2) chains.push(currentChain);

  return chains;
}
