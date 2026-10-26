// "AI muqabla" (his ask, 25 Oct: "option se pata bhi lag jayega kiska result sahi hai"): the same prompt to each free AI
// that may take it, so he judges the results side by side, blind (A / B), not the brand.
//
// Contestants: the app's free legs (Gemini, OpenRouter ":free"; AgentRouter is off, src/ai/provider-registry.js). One
// may take part only when free AI is on, its key is stored, it may get this privacy class, its model is free (a billed
// Gemini key or a paid OpenRouter id is refused: $0 rule), its circuit is not open ("busy / abhi band", not a loss) and
// Gemini's free day is not spent. Each gets one call with its chosen model (src/ai/llm.js askOneLeg: no cache, no
// backup models, no other AI), so the plan's call count is exact. Feedback text is refused before any call.
import { randomInt } from 'node:crypto';
import { AppError, invalid } from '../core/errors.js';
import { askOneLeg } from './llm.js';
import { TASK_PICKS, isFreeModelId, providerById } from './provider-registry.js';
import { PRIVACY, assertNoFeedbackText, providerAllows, resolvePrivacyClass } from './egress-guard.js';
import { circuitStatus } from './circuit-breaker.js';
import { getProviderHealth } from './provider-health.js';
import { errorKind } from './pick-note.js';

export const COMPARE_PROVIDERS = Object.freeze([...TASK_PICKS.public]);
// The tasks the engine accepts (the Studio and Ideas start 'script' and 'ideas': src/jobs/compare-job.js).
export const COMPARE_TASKS = Object.freeze(['script', 'ideas', 'extract', 'imagepost', 'scene', 'comments']);
const PRIVATE_TASKS = new Set(['scene', 'comments']);
export const MIN_CONTESTANTS = 2;
export const LABELS = Object.freeze(['A', 'B', 'C']);

const WHY = Object.freeze({
  free_off: 'Free AI off hai (Setup → AI)',
  off: 'app mein band',
  not_for_task: 'is kaam ke liye nahi',
  private: 'yeh kaam private hai: is AI ko nahi jaata',
  billed: 'Gemini key billed hai (free tier off): muqable mein nahi',
  paid: 'paid model: muqable mein nahi ($0 rule)',
  no_key: 'key nahi hai',
  busy: 'busy / abhi band (kuch baar fail hua, 15 min mein phir try hoga)',
  quota: 'aaj ka free quota khatam',
});

function assertTask(task) {
  if (!COMPARE_TASKS.includes(task)) throw invalid(`There is no AI muqabla for "${String(task).slice(0, 40)}"`);
}

/** The class a compare of `task` runs under: comments and scene rewrites are always private work. */
const classFor = (task, privacyClass) => (privacyClass === PRIVACY.PUBLIC && !PRIVATE_TASKS.has(task) ? PRIVACY.PUBLIC : PRIVACY.PRIVATE);

function whyNot({ p, model, settings, secrets, allowed, privacyClass, now }) {
  if (!settings.ai.freeFallbacks) return 'free_off';
  if (p.appUse === false) return 'off';
  if (!allowed.includes(p.id)) return 'not_for_task';
  if (!providerAllows(p, privacyClass)) return 'private';
  if (p.id === 'gemini' && settings.ai.gemini?.freeTier === false) return 'billed';
  if (p.freeModelsOnly && !isFreeModelId(model)) return 'paid';
  if (!secrets?.has?.(p.secretName)) return 'no_key';
  if (circuitStatus(p.id, now) === 'open') return 'busy';
  const health = getProviderHealth(p.id);
  if (health?.status === 'quota' && health.until && Date.parse(health.until) > now) return 'quota';
  return null;
}

/** Each free AI with its model and whether it may take part: { id, name, model, eligible, whyCode, why }. */
export function compareCandidates({ settings, secrets, task, privacyClass, now = Date.now() }) {
  assertTask(task);
  const allowed = PRIVATE_TASKS.has(task) ? TASK_PICKS.private : TASK_PICKS.public;
  const cls = classFor(task, privacyClass);
  return COMPARE_PROVIDERS.map((id) => {
    const p = providerById(id);
    const model = settings.ai.fallbackModels?.[p.modelKey] || p.defaultModel;
    const whyCode = whyNot({ p, model, settings, secrets, allowed, privacyClass: cls, now });
    return Object.freeze({ id, name: p.name, model, eligible: !whyCode, whyCode, why: whyCode ? WHY[whyCode] : null });
  });
}

// Before private work (a scene rewrite with his request, a viewer's comment) goes to OpenRouter: it is someone else's
// service, so the plan says so in one line.
const THIRD_PARTY = 'OpenRouter ke free models third-party service hain: yeh text unke server se hoke model tak jaata hai.';

const tooFewText = (providers) =>
  `Muqable ke liye kam se kam 2 free AI chahiye — ${providers.filter((p) => !p.eligible).map((p) => `${p.name}: ${p.why}`).join('; ')}`;

/**
 * What one compare would do, shown before it runs: the contestants, the number of AI calls (and how many come out of
 * Gemini's free daily quota), $0, and whether it can run. extraCalls: calls the task makes once before the compare
 * (a script's source summaries). notice: the third-party line, for private work that would go to OpenRouter.
 */
export function comparePlan({ settings, secrets, task, privacyClass, extraCalls = 0 }) {
  const providers = compareCandidates({ settings, secrets, task, privacyClass });
  const eligible = providers.filter((p) => p.eligible).slice(0, LABELS.length);
  const geminiCalls = eligible.filter((p) => p.id === 'gemini').length;
  const canRun = settings.ai.freeFallbacks && eligible.length >= MIN_CONTESTANTS;
  const why = !settings.ai.freeFallbacks ? WHY.free_off : canRun ? null : tooFewText(providers);
  const summary = [
    `1 muqabla = ${eligible.length} AI calls (${eligible.map((p) => `${p.name} 1`).join(' · ') || 'koi nahi'}), sab free: $0.`,
    geminiCalls ? `Gemini ke free daily quota se ${geminiCalls} call.` : '',
    extraCalls ? `Script se pehle sources ka summary: +${extraCalls} call (Source summary wale AI se, jaise naye script mein).` : '',
  ].filter(Boolean).join(' ');
  const cls = classFor(task, privacyClass);
  const notice = cls === PRIVACY.PRIVATE && eligible.some((p) => p.id === 'openrouter') ? THIRD_PARTY : null;
  return { task, privacyClass: cls, providers, calls: eligible.length, geminiCalls, extraCalls, usd: 0, canRun, why, summary, notice };
}

/** A new array in random order (crypto), so label A is not always the same AI. */
export function shuffle(list) {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = randomInt(i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** A failed result's line, without the AI's name or host (the view is blind until he picks). */
export function compareError(err) {
  if (err?.code === 'ai_leg_busy') return 'busy / abhi band';
  const { kind, status } = errorKind(err);
  const http = Number(err?.status) ? ` (HTTP ${Number(err.status)})` : '';
  const text = {
    busy: `busy (HTTP ${status})`, rate: `limit par${http}`, quota: 'aaj ka free quota khatam', timeout: 'time par jawab nahi aaya',
    bad_json: 'JSON sahi nahi bana', key_rejected: 'key reject hui', paid: 'paid model: nahi bheja', unreachable: 'pahunch nahi paaye',
  }[kind];
  return text ?? `fail hua${http}`;
}

async function askOne(candidate, label, args, now) {
  const startedAt = now();
  const took = () => Math.max(1, Math.round(now() - startedAt));
  try {
    const answer = await askOneLeg(candidate.id, { ...args, operation: `${args.task} (muqabla)` });
    return { label, provider: candidate.id, model: answer.model ?? candidate.model, outcome: 'ok', jsonStatus: answer.jsonRepaired ? 'repaired' : 'clean', ms: took(), data: answer.data, error: null };
  } catch (err) {
    if (err?.code === 'egress_blocked') throw err; // a privacy refusal is never shown as a provider's failure
    const busy = err?.code === 'ai_leg_busy';
    return { label, provider: candidate.id, model: candidate.model, outcome: busy ? 'busy' : 'failed', jsonStatus: err?.code === 'ai_bad_output' ? 'failed' : null, ms: took(), data: null, error: compareError(err) };
  }
}

/**
 * Send one prompt to each eligible free AI at once. Returns { privacyClass, entries, skipped }: entries in label order
 * (A, B, ...), each { label, provider, model, outcome: ok|failed|busy, jsonStatus: clean|repaired|failed|null, ms, data,
 * error }; skipped = the AIs left out and why. Throws compare_too_few (409) before any call when fewer than 2 may take
 * part. `order` (default: a random shuffle) and `now` are for tests; `beforeCalls` runs after the check, before calls.
 */
export async function runCompareCalls({ db, secrets, settings, task, system, user, schema, schemaName, privacyClass = null, jobId = null, contentId = null, now = Date.now, order = shuffle, beforeCalls = null }) {
  assertNoFeedbackText(system, user);
  const cls = resolvePrivacyClass({ task, privacyClass, system, user });
  const candidates = compareCandidates({ settings, secrets, task, privacyClass: cls, now: now() });
  const eligible = candidates.filter((c) => c.eligible);
  const skipped = candidates.filter((c) => !c.eligible).map((c) => ({ name: c.name, why: c.why }));
  if (eligible.length < MIN_CONTESTANTS) throw new AppError('compare_too_few', tooFewText(candidates), { status: 409 });
  beforeCalls?.();
  const lineup = order(eligible).slice(0, LABELS.length);
  const args = { db, secrets, settings, task, system, user, schema, schemaName, jobId, contentId, privacyClass: cls, now };
  const entries = await Promise.all(lineup.map((c, i) => askOne(c, LABELS[i], args, now)));
  return { privacyClass: cls, entries, skipped };
}
