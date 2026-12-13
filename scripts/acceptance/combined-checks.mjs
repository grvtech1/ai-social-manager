// Editor acceptance case D (a 1.25x section WITH changed sound levels): the pass rules, pure so a test can pin them.
export const COMBINED = Object.freeze({ lufs: -14, lufsTolerance: 0.5, truePeakMax: -1, balanceMin: 10 });

/** Checks on the measured section: loudness, true peak, exact frame count, a sped part in it, and the balance moved. */
export function combinedChecks({ lufs, truePeak, frames, planFrames, spedParts, balanceMoved }) {
  return {
    combinedLoudness: Math.abs(lufs - COMBINED.lufs) <= COMBINED.lufsTolerance,
    combinedTruePeak: truePeak <= COMBINED.truePeakMax,
    combinedFrames: Number.isInteger(frames) && frames === planFrames,
    combinedSped: spedParts >= 1,
    combinedBalance: balanceMoved >= COMBINED.balanceMin,
  };
}
