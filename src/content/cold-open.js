// Cold open: a real clip plays in the clip half during the first 1–3 seconds of a face-first video
// while the hook line is spoken. This keeps the viewer in (the hook lands visually before they can
// swipe). Only moving real footage opens a video: his screen recording or a stock clip. AI clips never
// do (his rule), and a page or motion card would need its own renderer in the clip half (until then it
// showed a black half, 23 Oct review). All functions are pure (no DB, no side effects).

import { invalid } from '../core/errors.js';

export const WORDS_PER_SECOND = 2.6;
export const COLD_OPEN_MIN_S = 1.0;
export const COLD_OPEN_MAX_S = 3.0;

const ELIGIBLE_KINDS = new Set(['recording', 'stock']);

/**
 * All body scenes (non-hook) whose b-roll is a real clip with its file (never AI, a page, a motion
 * card or face only). Returns an array of `{ sceneId, kind }` in document order.
 */
export function coldOpenOptions(pkg) {
  return (pkg.scenes ?? [])
    .filter((s) => s.role !== 'hook')
    .filter((s) => ELIGIBLE_KINDS.has(s.broll?.kind) && Boolean(s.broll.assetId))
    .map((s) => ({ sceneId: s.id, kind: s.broll.kind }));
}

// His screen recording is the real demo (the result itself); a stock clip only illustrates.
const KIND_PRIORITY = { recording: 0, stock: 1 };

/**
 * Suggest the best cold-open scene: his screen recording first, then a stock clip.
 * Returns `{ sceneId, kind }` or `null` when no real clip is available.
 */
export function suggestColdOpen(pkg) {
  const options = coldOpenOptions(pkg);
  if (!options.length) return null;
  return [...options].sort((a, b) => (KIND_PRIORITY[a.kind] ?? 99) - (KIND_PRIORITY[b.kind] ?? 99))[0];
}

/**
 * Resolve what the cold open should show, combining the package's explicit choice and the settings:
 *   - `pkg.coldOpen === null`  → explicitly off: null
 *   - `pkg.coldOpen !== undefined`  → owner chose a scene: verify it is still eligible (null if not)
 *   - `pkg.coldOpen === undefined`  → auto: use suggestion, unless settings say 'off'
 *
 * Returns `{ sceneId, kind }` (the chosen option) or `null` (no cold open).
 */
export function resolveColdOpen(pkg, settings) {
  const co = pkg.coldOpen;
  if (co === null) return null; // explicit off
  if (co !== undefined) {
    // Owner-chosen scene: must still be eligible
    return coldOpenOptions(pkg).find((o) => o.sceneId === co.sceneId) ?? null;
  }
  // Auto: respect the production.coldOpen setting (default 'auto')
  if ((settings?.production?.coldOpen ?? 'auto') === 'off') return null;
  return suggestColdOpen(pkg);
}

/**
 * How long the cold open should last (in seconds): until the end of the hook's first sentence,
 * clamped to [1, 3] and never past the hook scene. 0 = no cold open (a hook under 1 s): a cold open
 * longer than its scene would push every later clip late.
 *   - When real word timestamps are available, ends at the end of the first sentence's last word.
 *   - Otherwise estimates from the word count at WORDS_PER_SECOND.
 *
 * @param {string} narration  Hook scene narration text.
 * @param {Array|null} wordTimes  Measured word times in the video — `{ start, end }` (or `{ startRel, duration }`).
 * @param {number} hookDuration  The hook scene's audio duration in seconds.
 * @returns {number}
 */
export function coldOpenDuration(narration, wordTimes, hookDuration) {
  if (!(hookDuration >= COLD_OPEN_MIN_S)) return 0;
  // The point inside a number ("Gemini 3.8") does not end the sentence.
  const firstSentence = (String(narration ?? '').match(/^(?:[^.?!।]|(?<=\d)\.(?=\d))+/) ?? [''])[0].trim();
  const sentenceWords = Math.max(1, firstSentence.split(/\s+/).filter(Boolean).length);
  let end;
  if (wordTimes && wordTimes.length > 0) {
    const w = wordTimes[Math.min(sentenceWords - 1, wordTimes.length - 1)];
    end = Number.isFinite(w.end) ? w.end : (w.startRel ?? w.start ?? 0) + (w.duration ?? 0.3);
  } else {
    end = sentenceWords / WORDS_PER_SECOND;
  }
  return Math.min(hookDuration, Math.max(COLD_OPEN_MIN_S, Math.min(COLD_OPEN_MAX_S, end)));
}

/** What the package says now, in the owner's terms: 'auto', null (off) or a scene id. */
const storedChoice = (pkg) => (pkg.coldOpen === undefined ? 'auto' : pkg.coldOpen === null ? null : pkg.coldOpen.sceneId);

/**
 * The owner's cold-open choice on a package: { unchanged: true } when it is already the choice, else { pkg, note }.
 * Saves nothing (api-cold-open.js and how-save.js save it).
 */
export function coldOpenStep(pkg, sceneId) {
  if (storedChoice(pkg) === sceneId) return { unchanged: true };
  // 'auto': remove the explicit field so auto-suggestion takes over.
  if (sceneId === 'auto') {
    const { coldOpen: _dropped, ...rest } = pkg;
    return { pkg: rest, note: 'Cold open: back to auto' };
  }
  // null: explicit off.
  if (sceneId === null) return { pkg: { ...pkg, coldOpen: null }, note: 'Cold open: off' };
  // Scene id: must still be eligible (real clip, not AI, not hook).
  if (!coldOpenOptions(pkg).some((o) => o.sceneId === sceneId)) {
    throw invalid('That point cannot open the video: a cold open needs a stock clip or your screen recording there (not a page, a motion card or an AI clip)');
  }
  return { pkg: { ...pkg, coldOpen: { sceneId } }, note: 'Cold open: chosen' };
}
