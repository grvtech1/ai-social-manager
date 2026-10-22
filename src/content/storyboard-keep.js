// Which storyboard choices he made himself and should survive "Make it again".
// The storyboard records by:'owner' on any scene he changed through the pickers.
// On the next run we carry those choices forward unchanged: the AI replans only
// the scenes it still owns, so his deliberate picks are never quietly overwritten.

/**
 * His own choices from the current storyboard, indexed by scene id.
 * Only scenes where `by === 'owner'` are included, and only when their id
 * still exists in `pkg.scenes` — a script change that dropped a scene makes
 * carrying its old choice meaningless.
 * Pure: reads pkg, returns a new Map, mutates nothing.
 *
 * @param {object} pkg - The current content package.
 * @returns {Map<string, object>} sceneId → storyboard scene entry.
 */
export function keptChoices(pkg) {
  if (!pkg.storyboard?.scenes) return new Map();
  // Build a set of ids that still exist in the live script so stale choices
  // from a deleted scene are never accidentally re-applied.
  const liveIds = new Set((pkg.scenes ?? []).map((s) => s.id));
  return new Map(
    pkg.storyboard.scenes
      .filter((s) => s.by === 'owner' && liveIds.has(s.sceneId))
      .map((s) => [s.sceneId, s]),
  );
}
