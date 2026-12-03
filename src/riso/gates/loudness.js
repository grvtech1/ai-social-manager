// Gate: loudness check for riso render output.
// Target: -14 LUFS integrated ± 0.5, true peak <= -1 dBTP.
// Pure function: input is audioStats output { integratedLufs, truePeakDb }.
// Returns frozen { ok, message }.

const TARGET_LUFS = -14;
const LUFS_TOLERANCE = 0.5;
const MAX_TRUE_PEAK_DB = -1;

/**
 * @param {{ integratedLufs: number, truePeakDb: number }} stats
 * @returns {{ ok: boolean, message: string }}
 */
export function checkLoudness({ integratedLufs, truePeakDb } = {}) {
  if (!Number.isFinite(integratedLufs)) {
    return Object.freeze({ ok: false, message: 'Could not read integrated loudness — audio may be silent or corrupt.' });
  }
  if (!Number.isFinite(truePeakDb)) {
    return Object.freeze({ ok: false, message: 'Could not read true peak — audio may be silent or corrupt.' });
  }
  const diff = Math.abs(integratedLufs - TARGET_LUFS);
  if (diff > LUFS_TOLERANCE) {
    return Object.freeze({
      ok: false,
      message: `Integrated loudness ${integratedLufs.toFixed(1)} LUFS is outside the ±${LUFS_TOLERANCE} LUFS window around ${TARGET_LUFS} LUFS.`,
    });
  }
  if (truePeakDb > MAX_TRUE_PEAK_DB) {
    return Object.freeze({
      ok: false,
      message: `True peak ${truePeakDb.toFixed(1)} dBTP exceeds the ${MAX_TRUE_PEAK_DB} dBTP limit.`,
    });
  }
  return Object.freeze({ ok: true, message: '' });
}
