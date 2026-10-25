// What happened to a per-task pick (Settings → AI): a short reason for ai_task_calls and the scoreboard, and his
// Hinglish note in the job when another AI answered ("OpenRouter busy tha (503), is baar Gemini se bana."). Pure.
import { providerAllows } from './egress-guard.js';

// A pick that could not be asked for a reason of the app's own (no key, private work, a billed key, a paid model id) is
// 'skipped': not that AI's failure. Anything the provider did (busy, down, too slow, out of quota) is its failure.
const SKIPPED_KINDS = new Set(['no_key', 'private', 'billed', 'off', 'paid']);

const SAY = Object.freeze({
  no_key: { reason: 'key nahi', say: (n) => `${n} ki key nahi hai` },
  private: { reason: 'private', say: (n) => `${n} ko yeh private kaam nahi jaata` },
  billed: { reason: 'billed key', say: (n) => `${n} ki key billed hai (free tier off)` },
  off: { reason: 'off', say: (n) => `${n} is kaam ke liye band hai` },
  paid: { reason: 'paid model', say: (n) => `${n} ka model paid hai, isliye nahi bheja` },
  circuit: { reason: 'abhi band', say: (n) => `${n} abhi band hai (pichle minutes mein kai baar fail hua, 15 min baad phir try hoga)` },
  quota: { reason: 'quota', say: (n) => `${n} ka aaj ka free quota khatam` },
  timeout: { reason: 'timeout', say: (n) => `${n} ne time par jawab nahi diya` },
  rate: { reason: 'limit (429)', say: (n) => `${n} limit par tha (429)` },
  bad_json: { reason: 'bad json', say: (n) => `${n} ka jawab sahi JSON nahi tha` },
  key_rejected: { reason: 'key rejected', say: (n) => `${n} ne key reject ki` },
  unreachable: { reason: 'unreachable', say: (n) => `${n} tak pahunch nahi paaye` },
});

/** The kind of a leg's last error. */
export function errorKind(err) {
  if (!err) return { kind: 'other', code: 'unknown' };
  if (err.code === 'ai_quota') return { kind: 'quota' };
  if (err.code === 'ai_rate_limited' || Number(err.status) === 429) return { kind: 'rate' };
  if (err.code === 'ai_bad_output') return { kind: 'bad_json' };
  if (err.code === 'missing_requirement') return { kind: 'key_rejected' };
  if (err.code === 'paid_model_refused') return { kind: 'paid' };
  if (/timeout/i.test(String(err.message))) return { kind: 'timeout' };
  if (Number(err.status) >= 500) return { kind: 'busy', status: Number(err.status) };
  if (err.retryable) return { kind: 'unreachable' };
  return { kind: 'other', code: err.code ?? 'unknown' };
}

/** Why a pick was not in this call's leg list at all (its key, the privacy class, a billed Gemini key). */
export function unavailableKind(pick, { secrets, settings, privacyClass }) {
  if (!secrets?.has?.(pick.secretName)) return 'no_key';
  if (!providerAllows(pick, privacyClass)) return 'private';
  if (pick.id === 'gemini' && settings?.ai?.gemini?.freeTier === false) return 'billed';
  return 'off';
}

function phrase({ kind, status, code }) {
  if (kind === 'busy') return { reason: `busy (${status})`, say: (n) => `${n} busy tha (${status})` };
  return SAY[kind] ?? { reason: code ?? kind, say: (n) => `${n} fail hua (${code ?? kind})` };
}

/**
 * { outcome, reason, say } for a pick: outcome 'ok' (it answered), 'fell_back' (it failed, another answered), 'failed'
 * (every leg failed) or 'skipped' (not asked, for the app's own reason). `pickTry` is tryLeg's result for the pick.
 */
export function legOutcome({ pick, pickLeg, pickTry, answer, unavailable = 'off' }) {
  if (answer && answer.provider === pick.id) return { outcome: 'ok', reason: null, say: null };
  const kind = !pickLeg ? { kind: unavailable } : pickTry?.skipped ? { kind: 'circuit' } : errorKind(pickTry?.lastErr);
  const { reason, say } = phrase(kind);
  const outcome = SKIPPED_KINDS.has(kind.kind) ? 'skipped' : answer ? 'fell_back' : 'failed';
  return { outcome, reason, say };
}

/** His note when another AI answered for the pick; null when the pick answered itself or nobody did. */
export function pickNote({ pick, answer, outcome }) {
  if (!answer || !outcome.say || answer.id === pick.id) return null;
  return `${outcome.say(pick.name)}, is baar ${answer.name} se bana.`;
}
