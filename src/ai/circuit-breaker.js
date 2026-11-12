// A circuit breaker per free AI provider (plan 148): 3 provider faults within 5 minutes open it, and the provider is
// skipped for 15 minutes; then it is half-open (calls go through again): a success closes it, a fault opens it again.
// The state lives in memory only, so a restart closes every circuit. The clock is a parameter so tests never sleep.
// Each state is a new frozen object: nothing stored is changed in place, and reading never writes.

export const CIRCUIT_THRESHOLD = 3;
export const CIRCUIT_WINDOW_MS = 5 * 60_000;
export const CIRCUIT_OPEN_MS = 15 * 60_000;

const CLOSED = Object.freeze({ failures: Object.freeze([]), openUntil: 0 });
const circuits = new Map(); // provider id → { failures: number[] (times), openUntil: number (0 = never opened) }

const stateOf = (provider) => circuits.get(provider) ?? CLOSED;

/** 'closed' | 'open' | 'half_open' at time `now`. */
export function circuitStatus(provider, now = Date.now()) {
  const { openUntil } = stateOf(provider);
  if (!openUntil) return 'closed';
  return now < openUntil ? 'open' : 'half_open';
}

export function shouldSkip(provider, now = Date.now()) {
  return circuitStatus(provider, now) === 'open';
}

export function recordSuccess(provider) {
  circuits.delete(provider);
}

export function recordFailure(provider, now = Date.now()) {
  const status = circuitStatus(provider, now);
  if (status === 'open') return; // already skipped: the open time does not grow
  if (status === 'half_open') {
    circuits.set(provider, Object.freeze({ failures: Object.freeze([]), openUntil: now + CIRCUIT_OPEN_MS }));
    return;
  }
  const failures = Object.freeze([...stateOf(provider).failures.filter((at) => now - at < CIRCUIT_WINDOW_MS), now]);
  const opens = failures.length >= CIRCUIT_THRESHOLD;
  circuits.set(provider, Object.freeze({ failures: opens ? Object.freeze([]) : failures, openUntil: opens ? now + CIRCUIT_OPEN_MS : 0 }));
}

export function resetCircuit(provider) {
  circuits.delete(provider);
}

export function resetAllCircuits() {
  circuits.clear();
}

/**
 * Whether an error says the provider itself is down or overloaded (unreachable, timed out, 5xx, rate limited).
 * Not counted: a spent daily quota (it resets at a known time), an unusable answer (the provider did answer), a
 * retired model (404), a rejected key (that message must reach him, not hide behind "skipped"), and the app's own
 * refusals (egress / paid model).
 */
export function isProviderFault(err) {
  if (!err) return false;
  if (err.details?.network === true) return false; // this PC is offline (DNS / no route): it says nothing about the provider
  if (err.code === 'ai_rate_limited') return true;
  return err.code === 'integration_error' && (Boolean(err.retryable) || Number(err.status) >= 500);
}
