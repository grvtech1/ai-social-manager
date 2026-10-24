// Per-provider health state: tracks the last known outcome of each AI provider call
// so the health endpoint can surface a live status summary without hitting any API.
// Nothing sensitive is stored here — no keys, no prompts, no cost data.
//
// Status values:
//   'ok'         — last call succeeded
//   'quota'      — daily free-tier quota exhausted; resetAt = next reset ISO
//   'no_credit'  — billed account has no balance; until = when the 12-h skip window ends
//   'error'      — last call failed for another reason; code = short error code

const _state = new Map();

/**
 * Record the latest health outcome for a provider.
 * @param {string} provider — identifier matching FREE_FALLBACK_DEFS or settings.ai.provider
 * @param {{ status: string, resetAt?: string|null, until?: string|null, code?: string|null }} opts
 */
export function recordProviderHealth(provider, { status, resetAt = null, until = null, code = null }) {
  // Unify the "when will this clear?" timestamp into a single `until` field for the API.
  const resolvedUntil = status === 'quota' ? (resetAt ?? null) : status === 'no_credit' ? (until ?? null) : null;
  _state.set(provider, {
    name: provider,
    status,
    until: resolvedUntil,
    code: code ?? null,
    updatedAt: new Date().toISOString(),
  });
}

/** Returns the last recorded health state for a provider, or null if never recorded. */
export function getProviderHealth(provider) {
  return _state.get(provider) ?? null;
}

/** Returns an array of all recorded provider health states. */
export function getAllProviderHealth() {
  return [..._state.values()];
}

/** Clears all recorded states — used in tests and on app reset. */
export function clearProviderHealth() {
  _state.clear();
}
