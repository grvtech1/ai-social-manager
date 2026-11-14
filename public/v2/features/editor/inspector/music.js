// E1-C: inspector/music.js — music/audio limits.
// Pure: no DOM import. Used by the music inspector panel + tests. R4-V2 E1.

/**
 * Music track limits (plan §4.3).
 * volume: -60–0 dB (0 = full; -60 ≈ inaudible).
 * fadeIn / fadeOut: 0–10 s.
 */
export const MUSIC_LIMITS = Object.freeze({
  volume: { min: -60, max: 0 },   // dB
  fadeIn:  { min: 0,  max: 10 },  // seconds
  fadeOut: { min: 0,  max: 10 },  // seconds
});
