// E1-C: inspector/caption.js — caption and scene count limits.
// Pure: no DOM import. Used by the caption inspector panel + tests. R4-V2 E1.

/** Caption font-size range (plan §4.3: 24–100 pt). */
export const CAPTION_LIMITS = Object.freeze({
  fontSize: { min: 24, max: 100 },
  lineCount: { min: 1, max: 3 },
});

/** Scene count limits (plan §4.3: 3–10 scenes). Re-exported here so panel code
 *  imports from one place without pulling the full scene module. */
export const SCENE_LIMITS = Object.freeze({ min: 3, max: 10 });
