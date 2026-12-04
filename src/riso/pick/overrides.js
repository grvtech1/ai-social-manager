// Phase 5: Apply owner seed choices to a pick config (never mutate the loaded config).
// allowed: ".overrides" here are riso take choices (unit -> seed), not the QC override column (privacy grep in qc-override.test.js).
// His seed choices (overrides: { unitId: seed }) become 'force' entries in a NEW config object.
// The original config object is never modified. The result is frozen.

/**
 * Apply seed overrides to a pick config, returning a new frozen config object.
 * The original config is never mutated; force entries are merged (overrides win).
 *
 * @param {Readonly<object>} config    - pick.json config object (read-only)
 * @param {Record<string, number>} overrides - { unitId: seed }
 * @returns {Readonly<object>}  new frozen config object with merged force entries
 */
export function applyOverrides(config, overrides) {
  if (!overrides || typeof overrides !== 'object') return config;
  const entries = Object.entries(overrides);
  if (entries.length === 0) {
    // No overrides: still return a new frozen copy (never return the original object)
    return Object.freeze({ ...config, force: Object.freeze({ ...(config.force ?? {}) }) });
  }
  // Merge: existing force entries + new overrides (overrides win)
  const mergedForce = Object.freeze({ ...(config.force ?? {}), ...overrides });
  return Object.freeze({ ...config, force: mergedForce });
}
