// Phase 3A: free-space check for riso render jobs.
// Reuses freeMBOf from src/reels/engine-disk.js (same function, injected for tests).
// Returns a plain refusal object; never throws on low disk.
import { freeMBOf } from '../../reels/engine-disk.js';

/**
 * Check that the scratch drive has enough free space before starting a riso job.
 *
 * @param {string} scratchDir  - the directory that render scratch goes to
 * @param {{ minFreeDiskMB: number, freeMBOf?: (dir: string) => number }} opts
 * @returns {{ ok: boolean, freeMB: number|null, minMB: number, message: string }}
 */
export function checkRisoDisk(scratchDir, { minFreeDiskMB, freeMBOf: freeMBOfFn = freeMBOf } = {}) {
  // L6: validate minFreeDiskMB is an integer (like src/reels/engine-disk.js)
  if (!Number.isInteger(minFreeDiskMB) || minFreeDiskMB < 0) {
    throw new TypeError(`minFreeDiskMB must be a non-negative integer (got: ${minFreeDiskMB})`);
  }
  const minMB = minFreeDiskMB;
  let freeMB = null;
  try {
    freeMB = freeMBOfFn(scratchDir);
  } catch {
    return {
      ok: false,
      freeMB: null,
      minMB,
      message: `Could not read free disk space for the render scratch folder. Check that the drive is available.`,
    };
  }
  if (freeMB >= minMB) {
    return { ok: true, freeMB, minMB, message: '' };
  }
  return {
    ok: false,
    freeMB,
    minMB,
    message: `Not enough free space for a riso render (${freeMB} MB free, need ${minMB} MB). Free some disk space and try again.`,
  };
}
