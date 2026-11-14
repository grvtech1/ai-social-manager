// E1-C: inspector/move.js — move inspector limits.
// Pure: no DOM import. Moves are read-only in E1 (editing move timing = backlog E3-6).
// The inspector shows move metadata; full editing is blocked on the phone per api-editor-delivery.js:9.
// R4-V2 E1.

/**
 * Move limits (plan §4.3 / §8.3: move timing editing = E3-6 backlog).
 * In E1 the inspector is read-only: these limits are shown as the allowed range,
 * not enforced by the UI (no controls yet).
 */
export const MOVE_LIMITS = Object.freeze({
  durationS: { min: 0.1, max: 10 },  // seconds
  strength:  { min: 0,   max: 1 },   // 0 = none, 1 = full
});
