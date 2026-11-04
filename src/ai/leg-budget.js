// A daily budget per limited free leg (groq-cf leg), below the provider's free allowance and kept by the app itself. The
// $0 rule must hold even when the account behind a key is not on a free plan (the app cannot see that): Groq at most 800 calls
// and 160K tokens, Cloudflare at most 100 calls, per UTC day. Counts are kept in the existing `settings` table (key
// ai_leg_budget, no migration), so a restart does not forget them. A day the provider itself reports as spent is remembered
// too (spentUntil), so later calls send nothing until the reset. The clock is a parameter (tests pass a fake one); every
// state written is a new object, nothing stored is changed in place.
import { AppError } from '../core/errors.js';
import { nowIso } from '../core/util.js';
import { nextUtcMidnight } from './leg-quota.js';

export const LEG_BUDGET_KEY = 'ai_leg_budget';

/** Per UTC day. calls: requests sent (cache hits are not requests); tokens: as the provider reported them (null = no cap). */
export const LEG_DAILY_CAPS = Object.freeze({
  groq: Object.freeze({ calls: 800, tokens: 160_000 }),
  cloudflare: Object.freeze({ calls: 100, tokens: null }),
});

const utcDay = (ms) => new Date(ms).toISOString().slice(0, 10);
const FRESH = Object.freeze({ calls: 0, tokens: 0, spentUntil: null });

function readState(db, now) {
  const row = db.get('SELECT value_json FROM settings WHERE key = ?', LEG_BUDGET_KEY);
  let stored = null;
  try { stored = row ? JSON.parse(row.value_json) : null; } catch { stored = null; }
  const today = utcDay(now);
  const sameDay = stored?.day === today;
  const legs = {};
  for (const id of Object.keys(LEG_DAILY_CAPS)) {
    const old = stored?.legs?.[id] ?? FRESH;
    // The counts start again on a new UTC day; a spent day the provider reported may reach past midnight, so it stays until its time.
    legs[id] = {
      calls: sameDay ? Number(old.calls) || 0 : 0,
      tokens: sameDay ? Number(old.tokens) || 0 : 0,
      spentUntil: old.spentUntil && Date.parse(old.spentUntil) > now ? old.spentUntil : null,
    };
  }
  return { day: today, legs };
}

function writeState(db, state) {
  db.run('INSERT INTO settings (key, value_json, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at',
    LEG_BUDGET_KEY, JSON.stringify(state), nowIso());
}

const withLeg = (state, id, change) => ({ ...state, legs: { ...state.legs, [id]: { ...state.legs[id], ...change } } });

const fmt = (n) => Number(n).toLocaleString('en-US');

/**
 * Whether this leg may send another request now: { allowed: true } for a leg with no cap, or { allowed: false, until, why } with the
 * reset time (ISO) and a simple-English reason. A provider-reported spent day and the app's own caps both stop it.
 */
export function legBudgetCheck(db, legId, now = Date.now()) {
  const cap = LEG_DAILY_CAPS[legId];
  if (!cap) return { allowed: true };
  const leg = readState(db, now).legs[legId];
  if (leg.spentUntil) return { allowed: false, until: leg.spentUntil, why: 'the provider said its free day is used up' };
  if (leg.calls >= cap.calls) return { allowed: false, until: nextUtcMidnight(now), why: `the app stops at ${fmt(cap.calls)} calls a day, below the free allowance` };
  if (cap.tokens && leg.tokens >= cap.tokens) return { allowed: false, until: nextUtcMidnight(now), why: `the app stops at ${fmt(cap.tokens)} tokens a day, below the free allowance` };
  return { allowed: true };
}

/** The ai_quota error for a leg the app has stopped for today (null while it may send); no request is made for it. */
export function legBudgetBlock(db, leg, now = Date.now()) {
  const check = legBudgetCheck(db, leg.id, now);
  if (check.allowed) return null;
  return new AppError('ai_quota', `${leg.name}: daily limit reached (${check.why}; it resets at 00:00 UTC)`, {
    status: 429, retryable: false, details: { retryAfter: check.until },
    hint: `Daily limit reached: the app keeps ${leg.name} below its free allowance, so nothing can be charged. It resets at 00:00 UTC (5:30 AM India time); the next AI in your order answers meanwhile.`,
  });
}

/** One request is about to be sent: count it (before the request, so a crash cannot lose it). */
export function legBudgetReserve(db, legId, now = Date.now()) {
  if (!LEG_DAILY_CAPS[legId]) return;
  const state = readState(db, now);
  writeState(db, withLeg(state, legId, { calls: state.legs[legId].calls + 1 }));
}

/** The tokens a request used, as the provider reported them. */
export function legBudgetAddTokens(db, legId, tokens, now = Date.now()) {
  const n = Number(tokens);
  if (!LEG_DAILY_CAPS[legId] || !Number.isFinite(n) || n <= 0) return;
  const state = readState(db, now);
  writeState(db, withLeg(state, legId, { tokens: state.legs[legId].tokens + n }));
}

/** The provider said this leg's free day is spent: remember it until `until` (ISO; default the next UTC midnight). Returns that time, or null for a leg with no budget. */
export function legBudgetSpend(db, legId, until = null, now = Date.now()) {
  if (!LEG_DAILY_CAPS[legId]) return null;
  const at = until && Date.parse(until) > now ? until : nextUtcMidnight(now);
  writeState(db, withLeg(readState(db, now), legId, { spentUntil: at }));
  return at;
}

/** For GET /api/ai/health and Setup → AI: each limited leg's use today and whether the app has stopped it. */
export function legBudgetSummary(db, now = Date.now()) {
  const state = readState(db, now);
  return Object.entries(LEG_DAILY_CAPS).map(([id, cap]) => {
    const leg = state.legs[id];
    const stopped = legBudgetCheck(db, id, now);
    return {
      id, calls: leg.calls, callCap: cap.calls, tokens: leg.tokens, tokenCap: cap.tokens,
      spentUntil: leg.spentUntil, limitReached: !stopped.allowed, resetAt: stopped.allowed ? nextUtcMidnight(now) : stopped.until,
    };
  });
}
