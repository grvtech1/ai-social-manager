// Script-level quality gate. Runs existing QC checks over a package's hooks and scene
// narration and returns an advisory report. Pure: never mutates the package.
import { aiTells } from './human-writing.js';
import { unfinishedLines, rhythm } from './spoken.js';

// Mirror the thresholds used by rhythmCheck in spoken.js so behaviour stays consistent.
const RHYTHM_MIN_SENTENCES = 8;
const RHYTHM_MIN_CV = 0.3;

/**
 * Advisory quality check over a content package's hooks and scene narration.
 *
 * Runs three existing checks and returns a single report:
 *   1. `aiTells` — AI-sounding phrases (English always; Hinglish spoken formulas when hinglish=true)
 *   2. `unfinishedLines` — verbless Hinglish sentences that would sound like captions (hinglish=true only)
 *   3. `rhythm` — flat sentence-length spread that sounds read, not spoken
 *
 * The report is advisory: callers must never throw or block based on it.
 *
 * @param {object} pkg - Content package (not mutated).
 * @param {{ hinglish?: boolean }} opts
 *   hinglish: true → also apply Hinglish spoken-formula patterns and unfinished-line checks.
 * @returns {{ score: number, warnings: Array<{ line: string, phrase: string, fix: string }> }}
 *   score: 0–1, 1 means no issues; each warning reduces by 0.1, floored at 0.
 *   warnings: each entry describes one issue; `line` is the affected text,
 *             `phrase` is the specific problematic phrase, `fix` is a plain hint.
 */
export function checkScriptQuality(pkg, { hinglish = false } = {}) {
  const warnings = [];

  // Build [where, text] pairs for aiTells.
  // 'hook' and 'narration' are the labels that aiTells uses to decide which extra
  // spoken-formula patterns to apply when hinglish=true.
  const texts = [
    ...(pkg.hooks ?? []).map((h) => /** @type {[string, string]} */ (['hook', h.text ?? ''])),
    ...(pkg.scenes ?? []).map((s) => /** @type {[string, string]} */ (['narration', s.narration ?? ''])),
  ];

  // 1. AI-sounding phrases.
  for (const { phrase, instead } of aiTells(texts, [], { hinglish })) {
    warnings.push({ line: phrase, phrase, fix: instead });
  }

  // 2. Unfinished Hinglish lines (verbless sentences that sound like captions, not speech).
  if (hinglish) {
    for (const { sentence, reason } of unfinishedLines(pkg)) {
      warnings.push({
        line: sentence,
        phrase: sentence,
        fix: `line ends without a verb — end on hai/karo/milega (${reason})`, // hinglish-ok: Hinglish verb examples for writer guidance in QC fix text
      });
    }
  }

  // 3. Flat narration rhythm — all sentences the same length sounds read, not spoken.
  const r = rhythm(pkg);
  if (r.n >= RHYTHM_MIN_SENTENCES && r.cv < RHYTHM_MIN_CV) {
    warnings.push({
      line: `narration rhythm (spread ${r.cv.toFixed(2)})`,
      phrase: `Every sentence is ${r.min}–${r.max} words`,
      fix: 'Mix lengths the way you talk: a short check-in ("Theek hai?"), a normal line, one longer explanation', // hinglish-ok: Hinglish check-in example in QC fix text
    });
  }

  // Score: 1 = no issues; each warning reduces by 0.1, floored at 0.
  const score = warnings.length === 0 ? 1 : Math.max(0, 1 - warnings.length * 0.1);

  return { score, warnings };
}
