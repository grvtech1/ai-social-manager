// Gate: rendered video length vs narration length.
// Rules:
//   - durationS must be >= 80% of narrationS (not too short)
//   - durationS must be <= 2× narrationS (not too long)
//   - Both inputs must be positive finite numbers.
// Pure function. Returns frozen { ok, message }.

const MIN_RATIO = 0.80; // durationS / narrationS minimum
const MAX_RATIO = 2.00; // durationS / narrationS maximum

/**
 * @param {{ durationS: number, narrationS: number }} opts
 * @returns {{ ok: boolean, message: string }}
 */
export function checkLength({ durationS, narrationS } = {}) {
  if (!Number.isFinite(durationS) || durationS <= 0) {
    return Object.freeze({ ok: false, message: 'Video duration must be a positive number.' });
  }
  if (!Number.isFinite(narrationS) || narrationS <= 0) {
    return Object.freeze({ ok: false, message: 'Narration duration must be a positive number.' });
  }
  const ratio = durationS / narrationS;
  if (ratio < MIN_RATIO) {
    return Object.freeze({
      ok: false,
      message: `Video is too short: ${durationS.toFixed(1)} s vs ${narrationS.toFixed(1)} s narration (minimum ${(MIN_RATIO * 100).toFixed(0)}%).`,
    });
  }
  if (ratio > MAX_RATIO) {
    return Object.freeze({
      ok: false,
      message: `Video is too long: ${durationS.toFixed(1)} s vs ${narrationS.toFixed(1)} s narration (maximum ${MAX_RATIO}×).`,
    });
  }
  return Object.freeze({ ok: true, message: '' });
}
