// E1-C: inspector/voice.js — voice clip limits.
// Pure: no DOM import. Used by the voice inspector panel + tests. R4-V2 E1.

/**
 * Voice clip limits (plan §4.3).
 * minDuration: 0.8 s — a clip shorter than this produces choppy speech.
 * speed: 0.5–2.0 × (applied at generation time, not in the clip store).
 */
export const VOICE_LIMITS = Object.freeze({
  minDuration: 0.8,       // seconds: plan says ≥ 0.8 s
  speed: { min: 0.5, max: 2.0 },
  pitch: { min: -12, max: 12 }, // semitones
});
