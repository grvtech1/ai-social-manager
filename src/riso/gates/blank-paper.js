// Gate: blank-paper detector (G2).
// Input: array of { t: number, inkCoverage: number } sampled at 1 fps.
// Rule: fail if any continuous run where inkCoverage < INK_THRESHOLD lasts > BLANK_MAX_S seconds.
// Pure function. Returns frozen { ok, message, maxBlankRunS }.

const INK_THRESHOLD = 0.02; // below this = blank paper frame
const BLANK_MAX_S = 1.5;    // maximum allowed blank run

/**
 * @param {Array<{t: number, inkCoverage: number}>} samples
 * @returns {{ ok: boolean, message: string, maxBlankRunS: number }}
 */
export function checkBlankPaper(samples) {
  if (!Array.isArray(samples) || samples.length === 0) {
    return Object.freeze({ ok: true, message: '', maxBlankRunS: 0 });
  }
  let maxRun = 0;
  let currentRun = 0;
  for (const { inkCoverage } of samples) {
    if (typeof inkCoverage !== 'number' || inkCoverage < INK_THRESHOLD) {
      currentRun += 1;
      if (currentRun > maxRun) maxRun = currentRun;
    } else {
      currentRun = 0;
    }
  }
  if (maxRun > BLANK_MAX_S) {
    return Object.freeze({
      ok: false,
      message: `Blank paper detected: ${maxRun} consecutive blank frames (limit is ${BLANK_MAX_S} s).`,
      maxBlankRunS: maxRun,
    });
  }
  return Object.freeze({ ok: true, message: '', maxBlankRunS: maxRun });
}
