// Disk estimate for a riso render job.
// A riso render is simpler than the reels engine: no windowed cache.
// Budget per job:
//   segmentsMB: estimate 15 MB/min of output (riso renders uncompressed segments)
//   finalVideoMB: 50 MB ceiling for the muxed mp4
//   marginMB: 100 MB for scratch, logs, partial files
//   snapshotMB: passed in (episode folder snapshot size)
// Returns total MB needed as an integer.
import { invalid } from '../../core/errors.js';

const MB_PER_MIN = 15;    // segments estimate
const FINAL_VIDEO_MB = 50;
const MARGIN_MB = 100;

/**
 * @param {{ durationS: number, snapshotMB: number }} opts
 * @returns {number} integer MB
 */
export function estimateRisoDiskMB({ durationS, snapshotMB = 0 } = {}) {
  if (!Number.isFinite(durationS) || durationS <= 0) throw invalid('durationS must be a positive number');
  if (!Number.isFinite(snapshotMB) || snapshotMB < 0) throw invalid('snapshotMB must be a non-negative number');
  const mins = durationS / 60;
  const total = Math.ceil(mins * MB_PER_MIN + FINAL_VIDEO_MB + MARGIN_MB + snapshotMB);
  return total;
}
