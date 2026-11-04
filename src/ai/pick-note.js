// What happened to a per-task pick (Settings → AI): a short reason for ai_task_calls and the scoreboard, and his
// Hinglish note in the job when another AI answered ("OpenRouter busy tha (503), is baar Gemini se bana."). Pure.
import { providerAllows } from './egress-guard.js';

// A pick that could not be asked for a reason of the app's own (no key, private work, a billed key, a paid model id) is
// 'skipped': not that AI's failure. Anything the provider did (busy, down, too slow, out of quota) is its failure.
const SKIPPED_KINDS = new Set(['no_key', 'no_account_id', 'private', 'billed', 'off', 'paid', 'bad_setup', 'budget']);

const SAY = Object.freeze({
  no_key: { reason: 'no key', say: (n) => `${n} has no key` },
  no_account_id: { reason: 'no account ID', say: (n) => `${n} needs its account ID (Setup → Secrets)` }, // groq-cf leg
  bad_setup: { reason: 'setup problem', say: (n) => `${n} account ID is not valid (Setup → Secrets)` },
  budget: { reason: 'daily limit', say: (n) => `${n} daily limit reached` }, // the app's own daily limit for a leg (src/ai/leg-budget.js)
  private: { reason: 'private', say: (n) => `${n} cannot handle this private task` },
  billed: { reason: 'billed key', say: (n) => `${n} key is billed (free tier off)` },
  off: { reason: 'off', say: (n) => `${n} is off for this task` },
  paid: { reason: 'paid model', say: (n) => `${n} has a paid model, so it was not sent` },
  circuit: { reason: 'unavailable', say: (n) => `${n} is temporarily unavailable (failed recently, retry in 15 min)` },
  quota: { reason: 'quota', say: (n) => `${n} free daily quota is used up` },
  timeout: { reason: 'timeout', say: (n) => `${n} did not respond in time` },
  rate: { reason: 'rate limit (429)', say: (n) => `${n} was rate limited (429)` },
  bad_json: { reason: 'bad json', say: (n) => `${n} response was not valid JSON` },
  key_rejected: { reason: 'key rejected', say: (n) => `${n} rejected the key` },
  unreachable: { reason: 'unreachable', say: (n) => `${n} was unreachable` },
});

/** The kind of a leg's last error. */
export function errorKind(err) {
  if (!err) return { kind: 'other', code: 'unknown' };
  if (err.code === 'ai_quota') return { kind: 'quota' };
  if (err.code === 'ai_rate_limited' || Number(err.status) === 429) return { kind: 'rate' };
  if (err.code === 'ai_bad_output') return { kind: 'bad_json' };
  if (err.code === 'missing_requirement') return { kind: 'key_rejected' };
  if (err.code === 'paid_model_refused') return { kind: 'paid' };
  if (err.code === 'leg_setup_invalid') return { kind: 'bad_setup' };
  if (/timeout/i.test(String(err.message))) return { kind: 'timeout' };
  if (Number(err.status) >= 500) return { kind: 'busy', status: Number(err.status) };
  if (err.retryable) return { kind: 'unreachable' };
  return { kind: 'other', code: err.code ?? 'unknown' };
}

/** Why a pick was not in this call's leg list at all (its key, the privacy class, a billed Gemini key). */
export function unavailableKind(pick, { secrets, settings, privacyClass }) {
  if (!secrets?.has?.(pick.secretName)) return 'no_key';
  if (pick.accountIdSecret && !secrets.has(pick.accountIdSecret)) return 'no_account_id'; // groq-cf leg
  if (!providerAllows(pick, privacyClass)) return 'private';
  if (pick.id === 'gemini' && settings?.ai?.gemini?.freeTier === false) return 'billed';
  return 'off';
}

function phrase({ kind, status, code }) {
  if (kind === 'busy') return { reason: `busy (${status})`, say: (n) => `${n} was busy (${status})` };
  return SAY[kind] ?? { reason: code ?? kind, say: (n) => `${n} failed (${code ?? kind})` };
}

/**
 * { outcome, reason, say } for a pick: outcome 'ok' (it answered), 'fell_back' (it failed, another answered), 'failed'
 * (every leg failed) or 'skipped' (not asked, for the app's own reason). `pickTry` is tryLeg's result for the pick.
 */
export function legOutcome({ pick, pickLeg, pickTry, answer, unavailable = 'off' }) {
  if (answer && answer.provider === pick.id) return { outcome: 'ok', reason: null, say: null };
  const kind = !pickLeg ? { kind: unavailable } : pickTry?.budget ? { kind: 'budget' } : pickTry?.skipped ? { kind: 'circuit' } : errorKind(pickTry?.lastErr);
  const { reason, say } = phrase(kind);
  const outcome = SKIPPED_KINDS.has(kind.kind) ? 'skipped' : answer ? 'fell_back' : 'failed';
  return { outcome, reason, say };
}

/** His note when another AI answered for the pick; null when the pick answered itself or nobody did. */
export function pickNote({ pick, answer, outcome }) {
  if (!answer || !outcome.say || answer.id === pick.id) return null;
  return `${outcome.say(pick.name)}, this time from ${answer.name}.`;
}
