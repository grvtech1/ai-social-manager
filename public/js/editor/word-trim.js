// M2 Slice 2 — word-boundary trim snap utilities.
// Pure functions only: no DOM, no fetch — importable in Node tests and in the browser editor.
// Tagged: [slice2-word-trim]

/**
 * Find the nearest boundary in `boundaries` that is strictly within `snapThresholdMs` of `posMs`.
 * Returns the snapped time (ms), or null when nothing qualifies.
 * @param {number}   posMs            Current drag position in milliseconds.
 * @param {number[]} boundaries       Sorted or unsorted boundary times in milliseconds.
 * @param {number}   snapThresholdMs  Snap radius in ms (default 100 ms = 0.1 s).
 * @returns {number|null}
 */
export function nearestBoundary(posMs, boundaries, snapThresholdMs = 100) {
  let best = null;
  let bestDist = Infinity;
  for (const b of boundaries) {
    const dist = Math.abs(b - posMs);
    if (dist < snapThresholdMs && dist < bestDist) {
      bestDist = dist;
      best = b;
    }
  }
  return best;
}

/**
 * Decide whether a snapped handle should release from its snap point.
 * Returns true when the unsnapped drag position has moved more than `deadZoneMs` away.
 * Spec: dead-zone >= 80 ms prevents accidental snaps.
 * @param {number} snapMs      The time the handle is currently snapped to (ms).
 * @param {number} currentMs   The raw (unsnapped) drag position (ms).
 * @param {number} deadZoneMs  Movement threshold to release (default 80 ms).
 * @returns {boolean}
 */
export function shouldRelease(snapMs, currentMs, deadZoneMs = 80) {
  return Math.abs(currentMs - snapMs) > deadZoneMs;
}
