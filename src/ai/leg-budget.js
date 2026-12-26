// A daily budget per limited free leg (groq-cf leg), below the provider's free allowance and kept by the app itself. It limits
// what the app sends; it does NOT make a paid account free: a Groq Developer plan with a card or a Cloudflare Workers Paid plan
// can still be billed by the provider, so the Secrets hints and Setup say to use a Free-plan account without a card.
//   Groq: at most 800 calls and 160K tokens per UTC day. Groq's free limits are per model (console.groq.com/docs/rate-limits:
//   1K requests and 200K tokens each on 4 Nov; the page said 100 requests on 27 Dec, so the 800 below no longer stays under it). The app keeps ONE cap for the whole leg, below a single model's allowance: no model can
//   pass its own limit even if every call went to it, and a per-model cap would allow about three times as much in total.
//   Cloudflare: at most 100 calls and 8,000 Neurons per UTC day, under the 10,000 free Neurons (pricing page). Neurons use the
//   pricing page's per-model rates (provider-registry.js neuronsPerMillionTokens), and the WORST case of a call (its prompt plus
//   the whole output limit) is reserved when the call is claimed, then settled to the real usage after the reply. A reply with no
//   usage numbers, or an error after the request was sent, keeps the reservation. A model with no rate fails CLOSED (not called).
// Counts are kept in the existing `settings` table (key ai_leg_budget, no migration), so a restart does not forget them. A day
// the provider itself reports as spent is remembered too (spentUntil). The check and the reservation of a call are ONE
// synchronous step (legBudgetClaim), so calls started together cannot pass the cap together. A row the app cannot read, or one
// with a broken shape, fails CLOSED for the rest of the UTC day. The clock is a parameter; every state written is a new object.
import { AppError } from '../core/errors.js';
import { nowIso } from '../core/util.js';
import { PAID_ACCOUNT_NOTE, nextUtcMidnight } from './leg-quota.js';
import { providerById } from './provider-registry.js';

export const LEG_BUDGET_KEY = 'ai_leg_budget';

/** Per UTC day. calls: requests sent (cache hits are not requests); tokens / neurons: as the provider reported them (null = no cap). */
export const LEG_DAILY_CAPS = Object.freeze({
  groq: Object.freeze({ calls: 800, tokens: 160_000, neurons: null }),
  cloudflare: Object.freeze({ calls: 100, tokens: null, neurons: 8_000 }),
});

const FRESH = Object.freeze({ calls: 0, tokens: 0, neurons: 0, spentUntil: null });
const DAY_TEXT = /^\d{4}-\d{2}-\d{2}$/;
const COUNTERS = Object.freeze(['calls', 'tokens', 'neurons']);
const utcDay = (ms) => new Date(ms).toISOString().slice(0, 10);
const fmt = (n) => Number(n).toLocaleString('en-US');

// The adapter adds the JSON schema to the system prompt (src/ai/openai-compatible.js): room for it in every prompt estimate.
const SCHEMA_ALLOWANCE_TOKENS = 1500;

/** A safe over-estimate of a prompt's tokens (about 3 characters each, plus the schema the adapter adds). */
export function promptTokenEstimate(system, user) {
  return Math.ceil((String(system ?? '').length + String(user ?? '').length) / 3) + SCHEMA_ALLOWANCE_TOKENS;
}

/** The Neurons one request used, from the usage numbers and the pricing page's rates; 0 for a leg not counted in Neurons. No usage numbers: as if the whole output limit was used. */
export function neuronsFor(leg, model, usage) {
  const rates = leg?.neuronsPerMillionTokens?.[model];
  if (!rates) return 0;
  const input = Number(usage?.inputTokens) || 0;
  const output = Number(usage?.outputTokens) || 0;
  const outputBilled = input + output > 0 ? output : (leg.maxOutputTokensByModel?.[model] ?? leg.maxOutputTokens ?? 0);
  return (input * rates.input + outputBilled * rates.output) / 1_000_000;
}

/** The most Neurons one call could use: its prompt plus the whole output limit. null = this model has no rate (the call must not be made). */
export function worstCaseNeurons(leg, model, inputTokens) {
  const rates = leg?.neuronsPerMillionTokens?.[model];
  if (!rates) return null;
  const output = leg.maxOutputTokensByModel?.[model] ?? leg.maxOutputTokens ?? 0;
  return (inputTokens * rates.input + output * rates.output) / 1_000_000;
}

/** What a typical small call reserves (the leg's default model, a prompt of just the schema allowance): the "can it start at all" margin for Setup and compare. */
function smallestReserve(legId) {
  const cap = LEG_DAILY_CAPS[legId];
  const leg = providerById(legId);
  return cap?.neurons && leg ? (worstCaseNeurons(leg, leg.defaultModel, SCHEMA_ALLOWANCE_TOKENS) ?? 0) : 0;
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

const isPlain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isCount = (v) => v === undefined || (typeof v === 'number' && Number.isFinite(v) && v >= 0);

/** A stored row is usable only with a day like 2026-11-04, a plain legs object, and for each stored leg a plain object whose counters are numbers >= 0. */
function wellFormed(stored) {
  if (!isPlain(stored) || typeof stored.day !== 'string' || !DAY_TEXT.test(stored.day)) return false;
  if (stored.legs === undefined) return true;
  if (!isPlain(stored.legs)) return false;
  return Object.values(stored.legs).every((leg) => leg === undefined || (isPlain(leg) && COUNTERS.every((k) => isCount(leg[k]))));
}

function readState(db, now) {
  const today = utcDay(now);
  const row = db.get('SELECT value_json FROM settings WHERE key = ?', LEG_BUDGET_KEY);
  if (!row) return { day: today, legs: Object.fromEntries(Object.keys(LEG_DAILY_CAPS).map((id) => [id, { ...FRESH }])) };
  let stored;
  try { stored = JSON.parse(row.value_json); } catch { stored = undefined; }
  if (!wellFormed(stored)) {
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
      calls: sameDay ? (old.calls ?? 0) : 0,
      tokens: sameDay ? (old.tokens ?? 0) : 0,
      neurons: sameDay ? (old.neurons ?? 0) : 0,
      spentUntil: clampSpent(old.spentUntil, dayEnd, now),
    };
  }
  return { day: sameDay ? stored.day : today, legs };
}

const withLeg = (state, id, change) => ({ ...state, legs: { ...state.legs, [id]: { ...state.legs[id], ...change } } });

/** `reserve`: Neurons a call about to start would reserve (0 when only asking whether the leg is stopped). */
function checkLeg(leg, cap, now, reserve = 0) {
  if (leg.spentUntil) return { allowed: false, until: leg.spentUntil, why: 'its free day is used up, or the app could not read its own count' };
  if (leg.calls >= cap.calls) return { allowed: false, until: nextUtcMidnight(now), why: `the app stops at ${fmt(cap.calls)} calls a day, below the free allowance` };
  if (cap.tokens && leg.tokens >= cap.tokens) return { allowed: false, until: nextUtcMidnight(now), why: `the app stops at ${fmt(cap.tokens)} tokens a day, below the free allowance` };
  if (cap.neurons && leg.neurons + reserve >= cap.neurons) return { allowed: false, until: nextUtcMidnight(now), why: `the app stops at ${fmt(cap.neurons)} Neurons a day, below the free allowance (a call could pass it)` };
  return { allowed: true };
}

/** Whether this leg could start a typical call now: { allowed: true }, or { allowed: false, until, why }. No cap = allowed. */
export function legBudgetCheck(db, legId, now = Date.now()) {
  const cap = LEG_DAILY_CAPS[legId];
  return cap ? checkLeg(readState(db, now).legs[legId], cap, now, smallestReserve(legId)) : { allowed: true };
}

const blockedError = (leg, check) => new AppError('ai_quota', `${leg.name}: daily limit reached (${check.why}; it resets at 00:00 UTC)`, {
  status: 429, retryable: false, details: { retryAfter: check.until },
  hint: `Daily limit reached for ${leg.name}. ${PAID_ACCOUNT_NOTE} It resets at 00:00 UTC (5:30 AM India time); the next AI in your order answers meanwhile.`,
});

const noRateError = (leg, model) => new AppError('leg_rate_missing', `${leg.name}: the app has no Neuron rate for model "${String(model).slice(0, 80)}", so it was not called (it cannot keep that model under the free allowance)`, {
  status: 412, hint: `Setup → AI → ${leg.name} model: pick one of the listed models.`,
});

/**
 * ONE synchronous step before any await: check the leg's budget and, if it may send, count the call and reserve the worst case of
 * its Neurons. Returns { blocked, refused, reserved }: blocked = an ai_quota error (daily limit reached; no request is made),
 * refused = this model has no Neuron rate (fail closed), reserved = the Neurons held for this call (give them to
 * legBudgetSettle or legBudgetRelease). A leg with no cap is never blocked.
 */
export function legBudgetClaim(db, leg, model, inputTokens, now = Date.now()) {
  const cap = LEG_DAILY_CAPS[leg.id];
  const open = { blocked: null, refused: null, reserved: 0 };
  if (!cap) return open;
  let reserved = 0;
  if (cap.neurons) {
    const worst = worstCaseNeurons(leg, model, inputTokens);
    if (worst === null) return { ...open, refused: noRateError(leg, model) };
    reserved = worst;
  }
  const state = readState(db, now);
  const current = state.legs[leg.id];
  const check = checkLeg(current, cap, now, reserved);
  if (!check.allowed) return { ...open, blocked: blockedError(leg, check) };
  writeState(db, withLeg(state, leg.id, { calls: current.calls + 1, neurons: current.neurons + reserved }));
  return { ...open, reserved };
}

/** A claimed call never reached the network (a setup error): give back the call and its reserved Neurons. */
export function legBudgetRelease(db, legId, reserved = 0, now = Date.now()) {
  if (!LEG_DAILY_CAPS[legId]) return;
  const state = readState(db, now);
  const current = state.legs[legId];
  writeState(db, withLeg(state, legId, { calls: Math.max(0, current.calls - 1), neurons: Math.max(0, current.neurons - reserved) }));
}

/**
 * After a request was sent: settle to what it used. With usage numbers the reservation becomes the real Neurons (and the tokens
 * are counted); with none (a reply without usage, a timeout, a dropped connection, a 5xx, a 429) the worst-case reservation stays.
 */
export function legBudgetSettle(db, leg, model, usage, reserved = 0, now = Date.now()) {
  if (!LEG_DAILY_CAPS[leg.id]) return;
  const tokens = (Number(usage?.inputTokens) || 0) + (Number(usage?.outputTokens) || 0);
  if (!tokens) return; // unknown usage: the reservation (the worst case) stays
  const state = readState(db, now);
  const current = state.legs[leg.id];
  writeState(db, withLeg(state, leg.id, { tokens: current.tokens + tokens, neurons: Math.max(0, current.neurons - reserved + neuronsFor(leg, model, usage)) }));
}

/** The provider said this leg's free day is spent: remember it until `until` (ISO; at most the next UTC midnight). Returns that time, or null for a leg with no budget. */
export function legBudgetSpend(db, legId, until = null, now = Date.now()) {
  if (!LEG_DAILY_CAPS[legId]) return null;
  const midnight = nextUtcMidnight(now);
  const at = until && Date.parse(until) > now ? new Date(Math.min(Date.parse(until), Date.parse(midnight))).toISOString() : midnight;
  writeState(db, withLeg(readState(db, now), legId, { spentUntil: at }));
  return at;
}

/** A DIFFERENT key, token or account ID was saved for this leg (src/web/api-core.js): its counts and spent day start again (it may be another account). */
export function legBudgetReset(db, legId, now = Date.now()) {
  if (!LEG_DAILY_CAPS[legId]) return;
  writeState(db, withLeg(readState(db, now), legId, { ...FRESH }));
}

/** For GET /api/ai/health and Setup → AI: each limited leg's use today and whether the app has stopped it. */
export function legBudgetSummary(db, now = Date.now()) {
  const state = readState(db, now);
  return Object.entries(LEG_DAILY_CAPS).map(([id, cap]) => {
    const leg = state.legs[id];
    const check = checkLeg(leg, cap, now, smallestReserve(id));
    return {
      id, calls: leg.calls, callCap: cap.calls, tokens: leg.tokens, tokenCap: cap.tokens, neurons: Math.round(leg.neurons * 100) / 100, neuronCap: cap.neurons,
      spentUntil: leg.spentUntil, limitReached: !check.allowed, resetAt: check.allowed ? nextUtcMidnight(now) : check.until,
    };
  });
}
