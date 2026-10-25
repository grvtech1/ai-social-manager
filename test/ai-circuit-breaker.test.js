// Per-provider circuit breaker (src/ai/circuit-breaker.js). In memory; the clock is passed in, so nothing sleeps.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CIRCUIT_THRESHOLD, CIRCUIT_WINDOW_MS, CIRCUIT_OPEN_MS,
  circuitStatus, shouldSkip, recordFailure, recordSuccess, resetCircuit, resetAllCircuits, isProviderFault,
} from '../src/ai/circuit-breaker.js';
import { AppError, IntegrationError, MissingRequirementError } from '../src/core/errors.js';

const T0 = 1_800_000_000_000;
const failTimes = (p, n, at = T0) => { for (let i = 0; i < n; i += 1) recordFailure(p, at + i); };

test('the plan numbers: 3 failures in 5 minutes open it for 15 minutes', () => {
  assert.equal(CIRCUIT_THRESHOLD, 3);
  assert.equal(CIRCUIT_WINDOW_MS, 5 * 60_000);
  assert.equal(CIRCUIT_OPEN_MS, 15 * 60_000);
});

test('a provider starts closed and two failures keep it closed', () => {
  resetAllCircuits();
  assert.equal(circuitStatus('openrouter', T0), 'closed');
  failTimes('openrouter', 2);
  assert.equal(circuitStatus('openrouter', T0 + 10), 'closed');
  assert.equal(shouldSkip('openrouter', T0 + 10), false);
});

test('three failures inside the window open the circuit; it is skipped until the open time ends', () => {
  resetAllCircuits();
  failTimes('openrouter', 3);
  assert.equal(circuitStatus('openrouter', T0 + 10), 'open');
  assert.equal(shouldSkip('openrouter', T0 + 10), true);
  assert.equal(shouldSkip('openrouter', T0 + 2 + CIRCUIT_OPEN_MS - 1), true);
});

test('failures older than the window do not count', () => {
  resetAllCircuits();
  recordFailure('gemini', T0);
  recordFailure('gemini', T0 + 1);
  recordFailure('gemini', T0 + CIRCUIT_WINDOW_MS + 5); // the first two have aged out
  assert.equal(circuitStatus('gemini', T0 + CIRCUIT_WINDOW_MS + 6), 'closed');
});

test('after the open time it is half-open (calls go through); a success closes it', () => {
  resetAllCircuits();
  failTimes('agentrouter', 3);
  const later = T0 + 2 + CIRCUIT_OPEN_MS;
  assert.equal(circuitStatus('agentrouter', later), 'half_open');
  assert.equal(shouldSkip('agentrouter', later), false);
  recordSuccess('agentrouter');
  assert.equal(circuitStatus('agentrouter', later), 'closed');
  failTimes('agentrouter', 2, later);
  assert.equal(circuitStatus('agentrouter', later + 5), 'closed', 'the old failures were forgotten');
});

test('a failure while half-open opens it again for a full open time', () => {
  resetAllCircuits();
  failTimes('agentrouter', 3);
  const later = T0 + 2 + CIRCUIT_OPEN_MS;
  recordFailure('agentrouter', later);
  assert.equal(circuitStatus('agentrouter', later + 1), 'open');
  assert.equal(circuitStatus('agentrouter', later + CIRCUIT_OPEN_MS - 1), 'open');
  assert.equal(circuitStatus('agentrouter', later + CIRCUIT_OPEN_MS), 'half_open');
});

test('providers are independent, and resetCircuit clears one', () => {
  resetAllCircuits();
  failTimes('openrouter', 3);
  assert.equal(circuitStatus('gemini', T0 + 5), 'closed');
  resetCircuit('openrouter');
  assert.equal(circuitStatus('openrouter', T0 + 5), 'closed');
});

test('reading the status never changes it (no hidden writes)', () => {
  resetAllCircuits();
  failTimes('openrouter', 3);
  const later = T0 + 2 + CIRCUIT_OPEN_MS;
  assert.equal(circuitStatus('openrouter', later), 'half_open');
  assert.equal(circuitStatus('openrouter', T0 + 10), 'open', 'an earlier clock still sees it open');
});

test('only provider faults count: outages, timeouts, rate limits; not quota, bad output, refusals or a rejected key', () => {
  assert.equal(isProviderFault(new IntegrationError('HTTP 503', { retryable: true, status: 503 })), true);
  assert.equal(isProviderFault(new IntegrationError('Could not reach openrouter.ai: timeout', { retryable: true })), true);
  assert.equal(isProviderFault(new AppError('ai_rate_limited', 'rate limit', { status: 429, retryable: true })), true);
  assert.equal(isProviderFault(new IntegrationError('HTTP 404', { status: 404 })), false, 'a retired model is not an outage');
  assert.equal(isProviderFault(new AppError('ai_quota', 'day spent', { status: 429, retryable: true })), false);
  assert.equal(isProviderFault(new AppError('ai_bad_output', 'not JSON', { retryable: true })), false);
  assert.equal(isProviderFault(new AppError('egress_blocked', 'no', { status: 412 })), false);
  assert.equal(isProviderFault(new AppError('paid_model_refused', 'no', { status: 412 })), false);
  assert.equal(isProviderFault(new MissingRequirementError('The provider rejected the API key', 'x')), false);
  assert.equal(isProviderFault(null), false);
});
