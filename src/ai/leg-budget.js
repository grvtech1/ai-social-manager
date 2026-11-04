// A daily budget per limited free leg (groq-cf leg), below the provider's free allowance and kept by the app itself. It limits
// what the app sends; it does NOT make a paid account free: a Groq Developer plan with a card or a Cloudflare Workers Paid plan
// can still be billed by the provider, so the Secrets hints and Setup say to use a Free-plan account without a card.
//   Groq: at most 800 calls and 160K tokens per UTC day. Groq's free limits are per model (1K requests, 200K tokens each,
//   console.groq.com/docs/rate-limits). The app keeps ONE cap for the whole leg, below a single model's allowance: no model can
//   pass its own limit even if every call went to it, and a per-model cap would allow about three times as much in total.
//   Cloudflare: at most 100 calls and 8,000 Neurons per UTC day, under the 10,000 free Neurons (pricing page); Neurons are
//   counted from the usage numbers with the pricing page's per-model rates (provider-registry.js neuronsPerMillionTokens).
// Counts are kept in the existing `settings` table (key ai_leg_budget, no migration), so a restart does not forget them. A day
// the provider itself reports as spent is remembered too (spentUntil). The check and the reservation of a call are ONE
// synchronous step (legBudgetClaim), so calls started together cannot pass the cap together. A row the app cannot read fails
// CLOSED for the rest of the UTC day. The clock is a parameter (tests pass a fake one); every state written is a new object.
import { AppError } from '../core/errors.js';
import { nowIso } from '../core/util.js';
import { PAID_ACCOUNT_NOTE, nextUtcMidnight } from './leg-quota.js';

export const LEG_BUDGET_KEY = 'ai_leg_budget';

/** Per UTC day. calls: requests sent (cache hits are not requests); tokens / neurons: as the provider reported them (null = no cap). */
export const LEG_DAILY_CAPS = Object.freeze({
  groq: Object.freeze({ calls: 800, tokens: 160_000, neurons: null }),
  cloudflare: Object.freeze({ calls: 100, tokens: null, neurons: 8_000 }),
});

const FRESH = Object.freeze({ calls: 0, tokens: 0, neurons: 0, spentUntil: null });
const DAY_TEXT = /^\d{4}-\d{2}-\d{2}$/;
const utcDay = (ms) => new Date(ms).toISOString().slice(0, 10);
const fmt = (n) => Number(n).toLocaleString('en-US');

/** The Neurons one request used, from the usage numbers and the pricing page's rates; 0 for a leg not counted in Neurons. No usage numbers: as if the whole output limit was used. */
export function neuronsFor(leg, model, usage) {
  const rates = leg?.neuronsPerMillionTokens?.[model];
  if (!rates) return 0;
  const input = Number(usage?.inputTokens) || 0;
  const output = Number(usage?.outputTokens) || 0;
  const outputBilled = input + output > 0 ? output : (leg.maxOutputTokensByModel?.[model] ?? leg.maxOutputTokens ?? 0);
  return (input * rates.input + outputBilled * rates.output) / 1_000_000;
}

/** The stored "spent until" cut to the end of the day it was written for: a far-future value cannot lock a leg for good; odd text fails closed until that end. */
function clampSpent(value, dayEnd, now) {
  if (value === null || value === undefined) return null;
  const t = typeof value === 'number' ? value : typeof value === 'string' ? Date.parse(value) : Number.NaN;
  const end = Date.parse(dayEnd);
  const until = Number.isNaN(t) ? end : Math.min(t, end);
  return until > now ? new Date(until).toISOString() : null;
}

function closedState(now) {
  const legs = {};
  for (const [id, cap] of Object.entries(LEG_DAILY_CAPS)) legs[id] = { calls: cap.calls, tokens: cap.tokens ?? 0, neurons: cap.neurons ?? 0, spentUntil: nextUtcMidnight(now) };
  return { day: utcDay(now), legs };
}

function writeState(db, state) {
  db.run('INSERT INTO settings (key, value_json, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at',
    LEG_BUDGET_KEY, JSON.stringify(state), nowIso());
}

function readState(db, now) {
  const today = utcDay(now);
  const row = db.get('SELECT value_json FROM settings WHERE key = ?', LEG_BUDGET_KEY);
  if (!row) return { day: today, legs: Object.fromEntries(Object.keys(LEG_DAILY_CAPS).map((id) => [id, { ...FRESH }])) };
  let stored;
  try { stored = JSON.parse(row.value_json); } catch { stored = undefined; }
  if (!stored || typeof stored !== 'object' || Array.isArray(stored) || typeof stored.day !== 'string' || !DAY_TEXT.test(stored.day)) {
    // The app cannot read its own count: stop the limited legs for the rest of this UTC day (and write that down, so tomorrow starts clean).
    const closed = closedState(now);
    writeState(db, closed);
    return closed;
  }
  const sameDay = stored.day >= today; // a stored day after today (a clock set back) keeps its counts
  const dayEnd = nextUtcMidnight(Date.parse(`${stored.day}T00:00:00.000Z`));
  const legs = {};
  for (const id of Object.keys(LEG_DAILY_CAPS)) {
    const old = stored.legs?.[id] ?? FRESH;
    legs[id] = {
      calls: sameDay ? Math.max(0, Number(old.calls) || 0) : 0,
      tokens: sameDay ? Math.max(0, Number(old.tokens) || 0) : 0,
      neurons: sameDay ? Math.max(0, Number(old.neurons) || 0) : 0,
      spentUntil: clampSpent(old.spentUntil, dayEnd, now),
    };
  }
  return { day: sameDay ? stored.day : today, legs };
}

const withLeg = (state, id, change) => ({ ...state, legs: { ...state.legs, [id]: { ...state.legs[id], ...change } } });

function checkLeg(leg, cap, now) {
  if (leg.spentUntil) return { allowed: false, until: leg.spentUntil, why: 'its free day is used up, or the app could not read its own count' };
  if (leg.calls >= cap.calls) return { allowed: false, until: nextUtcMidnight(now), why: `the app stops at ${fmt(cap.calls)} calls a day, below the free allowance` };
  if (cap.tokens && leg.tokens >= cap.tokens) return { allowed: false, until: nextUtcMidnight(now), why: `the app stops at ${fmt(cap.tokens)} tokens a day, below the free allowance` };
  if (cap.neurons && leg.neurons >= cap.neurons) return { allowed: false, until: nextUtcMidnight(now), why: `the app stops at ${fmt(cap.neurons)} Neurons a day, below the free allowance` };
  return { allowed: true };
}

/** Whether this leg may send another request now: { allowed: true }, or { allowed: false, until, why } (reset time ISO, simple-English reason). No cap = allowed. */
export function legBudgetCheck(db, legId, now = Date.now()) {
  const cap = LEG_DAILY_CAPS[legId];
  return cap ? checkLeg(readState(db, now).legs[legId], cap, now) : { allowed: true };
}

const blockedError = (leg, check) => new AppError('ai_quota', `${leg.name}: daily limit reached (${check.why}; it resets at 00:00 UTC)`, {
  status: 429, retryable: false, details: { retryAfter: check.until },
  hint: `Daily limit reached for ${leg.name}. ${PAID_ACCOUNT_NOTE} It resets at 00:00 UTC (5:30 AM India time); the next AI in your order answers meanwhile.`,
});

/**
 * ONE synchronous step before any await: check the leg's budget and, if it may send, count the call. Returns { blocked: AppError }
 * (an ai_quota that says daily limit reached; no request is made for it) or { blocked: null }. A leg with no cap is never blocked.
 */
export function legBudgetClaim(db, leg, now = Date.now()) {
  const cap = LEG_DAILY_CAPS[leg.id];
  if (!cap) return { blocked: null };
  const state = readState(db, now);
  const check = checkLeg(state.legs[leg.id], cap, now);
  if (!check.allowed) return { blocked: blockedError(leg, check) };
  writeState(db, withLeg(state, leg.id, { calls: state.legs[leg.id].calls + 1 }));
  return { blocked: null };
}

/** A claimed call never reached the network (a setup error): give it back. */
export function legBudgetRelease(db, legId, now = Date.now()) {
  if (!LEG_DAILY_CAPS[legId]) return;
  const state = readState(db, now);
  writeState(db, withLeg(state, legId, { calls: Math.max(0, state.legs[legId].calls - 1) }));
}

/** What a request used, as the provider reported it: tokens, and for Cloudflare the Neurons (pricing-page rates). */
export function legBudgetAddUsage(db, leg, model, usage, now = Date.now()) {
  if (!LEG_DAILY_CAPS[leg.id]) return;
  const state = readState(db, now);
  const tokens = (Number(usage?.inputTokens) || 0) + (Number(usage?.outputTokens) || 0);
  const neurons = neuronsFor(leg, model, usage);
  if (!tokens && !neurons) return;
  const now0 = state.legs[leg.id];
  writeState(db, withLeg(state, leg.id, { tokens: now0.tokens + tokens, neurons: now0.neurons + neurons }));
}

/** The provider said this leg's free day is spent: remember it until `until` (ISO; at most the next UTC midnight). Returns that time, or null for a leg with no budget. */
export function legBudgetSpend(db, legId, until = null, now = Date.now()) {
  if (!LEG_DAILY_CAPS[legId]) return null;
  const midnight = nextUtcMidnight(now);
  const at = until && Date.parse(until) > now ? new Date(Math.min(Date.parse(until), Date.parse(midnight))).toISOString() : midnight;
  writeState(db, withLeg(readState(db, now), legId, { spentUntil: at }));
  return at;
}

/** A new key, token or account ID was saved for this leg: its counts and spent day start again (the new key may be another account). */
export function legBudgetReset(db, legId, now = Date.now()) {
  if (!LEG_DAILY_CAPS[legId]) return;
  writeState(db, withLeg(readState(db, now), legId, { ...FRESH }));
}

/** For GET /api/ai/health and Setup → AI: each limited leg's use today and whether the app has stopped it. */
export function legBudgetSummary(db, now = Date.now()) {
  const state = readState(db, now);
  return Object.entries(LEG_DAILY_CAPS).map(([id, cap]) => {
    const leg = state.legs[id];
    const check = checkLeg(leg, cap, now);
    return {
      id, calls: leg.calls, callCap: cap.calls, tokens: leg.tokens, tokenCap: cap.tokens, neurons: Math.round(leg.neurons * 100) / 100, neuronCap: cap.neurons,
      spentUntil: leg.spentUntil, limitReached: !check.allowed, resetAt: check.allowed ? nextUtcMidnight(now) : check.until,
    };
  });
}
