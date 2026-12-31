// Provider-neutral entry point for structured AI calls: cache → budget gate → call → cost record.
import { anthropicStructured } from './anthropic.js';
import { localAiOrigin, localStructured } from './local.js';
import { openaiCompatibleStructured } from './openai-compatible.js';
import { GEMINI_OPENAI_BASE } from './models.js';
import { assertBudget, estimateTokens, llmCost, llmRates, recordCost } from '../core/costs.js';
import { getOps, getSettings } from '../core/settings.js';
import { AppError, MissingRequirementError, conflict } from '../core/errors.js';
import { assertSamePolicy, settingsForHisWords } from '../content/his-words.js';
import { canonicalJson, nowIso, sha256 } from '../core/util.js';
import { checkBaseUrlChange } from '../core/local-tools.js';
import { recordProviderHealth } from './provider-health.js';
import { DEFAULT_FALLBACK_CHAIN, PROVIDERS, assertFreeModel, isAppLeg, legHasSecrets, orderIsClosed, providerById, readTaskPick } from './provider-registry.js';
import { legAccountId, legBaseUrl } from './leg-endpoint.js'; // groq-cf leg
import { legBudgetClaim, legBudgetRelease, legBudgetReset, legBudgetSettle, legBudgetSpend, promptTokenEstimate } from './leg-budget.js'; // groq-cf leg
import { addEvent } from '../jobs/queue.js';
import { recordToolCall } from '../ops/tool-calls.js';
import { failureOf } from './failure-class.js';
import { legOutcome, pickNote, unavailableKind } from './pick-note.js';
import { isProviderFault, recordFailure, recordSuccess, resetCircuit, shouldSkip } from './circuit-breaker.js';
import {
  PRIVACY, assertMainAiHost, assertNoFeedbackText, assertProviderAllowed, assertProviderHost, providerAllows, resolvePrivacyClass,
} from './egress-guard.js';

// Expected output size per task, used only for the pre-call estimate. Thinking tokens bill as
// output, so the estimate multiplies by an effort factor.
const EXPECTED_OUTPUT = { extract: 1500, script: 4500, comments: 1200, ideas: 6000, variant: 4500, scene: 1200, default: 2000 };
const EFFORT_FACTOR = { low: 1.3, medium: 2, high: 3, xhigh: 4, max: 5 };

// The free legs (src/ai/provider-registry.js) are tried in Settings → AI's fallback order when the main AI cannot
// answer, or first when a task has its own pick. Each is used only if its secret is present, its key goes only to its
// own host, a public-only relay (AgentRouter) only gets public calls, and every leg is $0 in the cost ledger (OpenRouter
// sends only ":free" ids). Within a leg, models step down when one is busy (503), rate-limited or retired (404).

/** Which errors from the primary provider should trigger a free-fallback attempt. */
function isFallbackTrigger(err) {
  return (
    err.code === 'ai_no_credit' ||
    err.code === 'ai_rate_limited' ||
    (err.code === 'missing_requirement' && /API key|rejected/.test(err.message)) ||
    (err.code === 'integration_error' && Boolean(err.retryable)) ||
    // The chosen model does not exist or this key may not use it (12 Oct: "gpt-6 ... no access").
    (err.code === 'integration_error' && err.status === 404)
  );
}

// ── Smart switch ────────────────────────────────────────────────────────────
// A primary that cannot answer (no credit, model missing, key rejected) is paused for a while, so
// every script goes straight to the free fallback instead of failing on the primary first. When the
// pause ends the primary is asked again; its first answer ends the pause (credit added = back on it).
// Saving a new key ends the pause at once (clearAiPrimaryPause, called by the secrets API).
const PAUSE_KEY = 'ai_primary_pause';
const MINUTE = 60_000;

function pauseFor(err) {
  if (err.code === 'ai_no_credit') return 6 * 60 * MINUTE;
  if (err.code === 'integration_error' && err.status === 404) return 24 * 60 * MINUTE; // model missing / not allowed
  if (err.code === 'missing_requirement') return 24 * 60 * MINUTE; // key missing or rejected
  if (err.code === 'ai_rate_limited') return 10 * MINUTE;
  return 5 * MINUTE; // busy or unreachable
}

/** The current pause of the primary provider ({ provider, model, until, reason, code }), or null. */
export function aiPrimaryPause(db) {
  const row = db.get('SELECT value_json FROM settings WHERE key = ?', PAUSE_KEY);
  if (!row) return null;
  try {
    const pause = JSON.parse(row.value_json);
    return Date.parse(pause.until) > Date.now() ? pause : null;
  } catch {
    return null;
  }
}

export function clearAiPrimaryPause(db) {
  db.run('DELETE FROM settings WHERE key = ?', PAUSE_KEY);
}

/** What a provider's last answer says about it, for GET /api/ai/health (src/ai/provider-health.js). */
function noteHealth(provider, err = null) {
  if (!err) recordProviderHealth(provider, { status: 'ok' });
  else if (err.code === 'ai_no_credit') recordProviderHealth(provider, { status: 'no_credit', until: new Date(Date.now() + pauseFor(err)).toISOString() });
  else if (err.code === 'ai_quota') recordProviderHealth(provider, { status: 'quota', resetAt: err.details?.retryAfter ?? null });
  else recordProviderHealth(provider, { status: 'error', code: err.code ?? 'unknown' });
}

/**
 * When every route is shut until a known time: the main AI has no credit (or its own day is spent) and the free
 * fallback's day is spent. The script job then waits for that reset (handlers.js deferForQuota) instead of failing.
 * A main AI that is only busy or rate-limited is not a wall: it may answer in minutes.
 * groq-cf leg: `spentUntil` is set only when EVERY leg that was tried reported a spent day (tryFreeFallbacks): one busy, skipped
 * or refused leg may answer in minutes, so a last leg's quota must not hide it.
 */
function quotaWall(mainErr, spentUntil) {
  return spentUntil && ['ai_no_credit', 'ai_quota'].includes(mainErr?.code) ? spentUntil : null;
}

function pausePrimary(db, { provider, model }, err) {
  const pause = { provider, model, code: err.code, status: err.status ?? null, reason: String(err.message).slice(0, 300), until: new Date(Date.now() + pauseFor(err)).toISOString(), since: nowIso() };
  db.run('INSERT INTO settings (key, value_json, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at',
    PAUSE_KEY, JSON.stringify(pause), nowIso());
}

/** The free legs this call may use, in order: the task's own pick first (`first`), then the fallback order. */
function legOrder(settings, first) {
  const chain = settings.ai.fallbackChain ?? DEFAULT_FALLBACK_CHAIN;
  return first ? [first, ...chain.filter((id) => id !== first)] : chain;
}

/**
 * Free legs whose secrets are stored and that may get this call's privacy class, in order. A call with no class is
 * private: a public-only relay is never in its list.
 */
function availableFallbacks(settings, secrets, { privacyClass = PRIVACY.PRIVATE, first = null } = {}) {
  if (!settings.ai.freeFallbacks) return [];
  // `fallbackOnly` (set by a task's own settings, e.g. AI Edit: Gemini only) narrows the list.
  const only = settings.ai.fallbackOnly ?? null;
  return legOrder(settings, first)
    .map(providerById)
    .filter(Boolean)
    .filter((p) => isAppLeg(p.id)) // AgentRouter: off for the app (its terms forbid content work)
    .filter((p) => !only || only.includes(p.id))
    .filter((p) => legHasSecrets(p, secrets)) // groq-cf leg: Cloudflare needs its account ID too
    // A Gemini key with freeTier: false is a billed key — using it as a free fallback would
    // record ₹0 while charging real money. Leave it out; the main Gemini path handles billing.
    .filter((p) => p.id !== 'gemini' || settings.ai.gemini?.freeTier !== false)
    .filter((p) => providerAllows(p, privacyClass))
    .map((p) => ({ ...p, model: settings.ai.fallbackModels?.[p.modelKey] ?? p.defaultModel }));
}

/** Stored-key legs that were left out only because this call is private (for a clear refusal). */
function legsRefusedForPrivacy(settings, secrets, first) {
  return legOrder(settings, first).map(providerById).filter((p) => p && isAppLeg(p.id) && secrets.has(p.secretName) && !providerAllows(p, PRIVACY.PRIVATE));
}

/** A key was saved (secrets API): the free leg that uses it is asked again at once, even if its circuit was open. */
export function forgetLegFailures(secretName, db = null, { changed = true } = {}) {
  PROVIDERS.filter((p) => p.secretName === secretName || p.accountIdSecret === secretName).forEach((p) => {
    resetCircuit(p.id); // groq-cf leg: the account ID counts too
    // A DIFFERENT value may be another account: the leg's daily counts and spent day start again. Saving the same value again changes nothing
    // there, so it cannot be used to get round the app's own cap.
    if (db && changed) legBudgetReset(db, p.id);
  });
}

/**
 * The task's own free leg from Settings → AI, or null for the main AI's path (then the fallback order): a task with no
 * pick, free AI switched off, or a Gemini pick while Gemini is the main AI (its own path keeps the pause, the budget
 * check and the script's wait for the quota reset). A stored "auto" reads as Gemini.
 */
function taskPick(settings, task) {
  const pick = readTaskPick(settings.ai.taskProviders?.[task]);
  if (!settings.ai.freeFallbacks || !pick) return null;
  if (pick === 'gemini' && settings.ai.provider === 'gemini') return null;
  return pick;
}

/**
 * True when an AI call can be made — either via the configured primary provider, or via a free
 * fallback whose secret is stored (secrets is optional; omit when secrets are unavailable).
 * A public-only relay counts only for a caller that says its call is public; `task` counts the free AI picked for that work.
 */
export function aiConfigured(settings, secrets = null, { privacyClass = PRIVACY.PRIVATE, task = null } = {}) {
  if (settings.ai.provider === 'local') return Boolean(settings.ai.local?.model);
  if (['anthropic', 'openai_compatible', 'gemini'].includes(settings.ai.provider)) return true;
  if (secrets && availableFallbacks(settings, secrets, { privacyClass, first: task && taskPick(settings, task) }).length > 0) return true;
  return false;
}

export function describeProvider(settings) {
  if (settings.ai.provider === 'local') return { provider: 'local', model: settings.ai.local?.model ?? null };
  if (settings.ai.provider === 'anthropic') return { provider: 'anthropic', model: settings.ai.anthropic.model };
  if (settings.ai.provider === 'openai_compatible') return { provider: 'openai_compatible', model: settings.ai.openaiCompatible.model };
  if (settings.ai.provider === 'gemini') return { provider: 'gemini', model: settings.ai.gemini.model };
  return { provider: 'template', model: null };
}

export function estimateCallUsd(settings, { system, user, task, effort }) {
  const { provider, model } = describeProvider(settings);
  if (provider === 'template') return 0;
  const rate = llmRates(settings, provider, model);
  const out = (EXPECTED_OUTPUT[task] ?? EXPECTED_OUTPUT.default) * (provider === 'anthropic' ? EFFORT_FACTOR[effort] ?? 2 : 1);
  return llmCost(rate, estimateTokens(system) + estimateTokens(user), out);
}

function cachedAnswer(call, leg, model, cacheKey) {
  const { db, settings, schema, task, jobId, contentId } = call;
  if (!settings.ai.cacheResponses || call.fresh) return null;
  const hit = db.get('SELECT response_json FROM ai_cache WHERE key = ?', cacheKey);
  const parsed = hit ? schema.safeParse(JSON.parse(hit.response_json)) : null;
  if (!parsed?.success) return null;
  recordCost(db, settings, { provider: leg.id, operation: `${task} (cached)`, model, estimatedUsd: 0, actualUsd: 0, jobId, contentId, cached: true });
  noteCall(call, leg.id, (call.now ?? Date.now)(), null, true);
  return { data: parsed.data, provider: leg.id, model, cached: true, usd: 0 };
}

/** One provider request (or an ai_cache hit) into tool_calls: ok, or its error code, class and HTTP status. Never throws: a broken clock must not hide the real answer or error. */
function noteCall(call, provider, startedMs, err = null, cacheHit = false) {
  try {
    recordToolCall(call.db, {
      kind: 'llm', provider, task: call.costOperation ?? call.task, startedMs, durationMs: (call.now ?? Date.now)() - startedMs,
      ok: !err, errorCode: err ? String(err.code ?? 'error') : null, ...(err ? failureOf(err) : {}), cacheHit, contentId: call.contentId,
    });
  } catch { /* telemetry only */ }
}

/**
 * A request that may no longer be sent (he took his yes back, or the video changed, while the call waited). It ends the whole call: no backup
 * model and no other AI is asked, and no provider is blamed for it. The callers of this file get the reason itself (`cause`).
 */
class Stopped extends Error {
  constructor(cause) {
    super(cause.message, { cause });
    this.code = cause.code;
  }
}

async function orItsReason(work) {
  try { return await work; } catch (err) { throw err instanceof Stopped ? err.cause : err; }
}

/**
 * What runs right before EVERY request of a call, a backup model's and a second try too: the caller's own `check`, and his answer about his words
 * and what Settings says of the free AI, both as they are now.
 */
function guardOf({ db, asked, settings, task, contentId, toldNow, check }) {
  const before = settings === asked ? null : getSettings(db); // null: none of his words, or they stay on this PC
  return () => {
    try {
      check?.();
      if (before) assertSamePolicy(before, getSettings(db));
      const now = settingsForHisWords({ db, settings: asked, task, contentId, toldNow });
      if (settings === asked && now !== asked) throw conflict('This video got a recording while the AI was asked. Ask again.');
    } catch (err) { throw new Stopped(err); }
  };
}

/** Send one provider request and record it in tool_calls; the request's own result or error is passed on unchanged. */
export async function recorded(call, provider, request) {
  let startedMs;
  try { startedMs = (call.now ?? Date.now)(); } catch { startedMs = Date.now(); }
  let result;
  try {
    result = await request();
  } catch (err) {
    noteCall(call, provider, startedMs, err ?? {}); // even a thrown null/undefined counts as a failure
    throw err;
  }
  noteCall(call, provider, startedMs);
  return result;
}

// A leg's own timeout is its whole budget, across its backup models too (25 Oct: three busy OpenRouter models at 150 s
// each held the ideas job for 7+ minutes). A model is not started with less than this left.
export const LEG_MIN_MODEL_MS = 15_000;
/** The most time one call spends on the free fallback legs in turn (settings.ai.callDeadlineMs overrides). */
export const DEFAULT_CALL_DEADLINE_MS = 300_000;

/** What is left of a leg's time budget (its timeoutMs) at `at`, for a leg started at `startedAt`. */
export function legTimeLeft(leg, startedAt, at) {
  return Math.max(0, leg.timeoutMs - (at - startedAt));
}

/**
 * One free leg: its chosen model, then its backups (only for busy / limited / retired models), all within the leg's own
 * timeout. Returns { answer } or { failures, notes, lastErr, skipped, quotaUntil }: failures are request errors, notes are calls the
 * app itself did not make (an open circuit, a paid model id, time used up); skipped = the circuit was open; quotaUntil = the leg's
 * day is spent until then (every request said so, or the app's own daily budget stopped it). A leg whose
 * requests failed for a provider fault counts once in its circuit.
 */
async function tryLeg(leg, call) {
  const { db, secrets, settings, task, system, user, schema, schemaName, jobId, contentId, privacyClass } = call;
  const operation = call.costOperation ?? task;
  if (shouldSkip(leg.id)) return { failures: [], notes: [`${leg.id}: skipped for now (it failed several times in the last minutes; it is asked again after a 15-minute pause)`], lastErr: null, skipped: true };
  // Belt and braces (the leg list is already filtered): the privacy class and the host, before the key is read.
  assertProviderAllowed(leg, privacyClass);
  assertProviderHost(leg, `${leg.baseUrl.replace(/\/$/, '')}/chat/completions`);
  const clock = call.now ?? Date.now;
  const startedAt = clock();
  const failures = [];
  const notes = [];
  let lastErr = null;
  let fault = false;
  let attempts = 0; // requests really sent (groq-cf leg: a leg is spent for the day only when every one of them said so)
  let quotaHits = 0;
  let quotaUntil = null;
  for (const model of [...new Set([leg.model, ...leg.backupModels])]) {
    try {
      assertFreeModel(leg, model); // OpenRouter: a paid id is never sent ($0 rule)
    } catch (err) {
      notes.push(`${leg.id}: ${err.message}`);
      lastErr = err;
      continue;
    }
    // Each model has its own cache bucket (provider+model are part of the key).
    const cacheKey = sha256(canonicalJson({ provider: leg.id, model, system, user, schemaName }));
    const cached = cachedAnswer(call, leg, model, cacheKey);
    if (cached) return { answer: cached };
    const left = legTimeLeft(leg, startedAt, clock());
    if (left < LEG_MIN_MODEL_MS) {
      notes.push(`${leg.id}: no time left for ${model} (the leg's ${Math.round(leg.timeoutMs / 1000)} s were used by its earlier models)`);
      break;
    }
    // groq-cf leg: ONE synchronous step before any await: a leg the app has stopped for today (its own daily budget, or a day the provider said
    // was spent) sends nothing; otherwise this call is counted now, so calls started together cannot pass the cap together.
    const { blocked, refused, reserved } = legBudgetClaim(db, leg, model, promptTokenEstimate(system, user), clock());
    if (refused) { // a model with no Neuron rate fails closed: not called
      notes.push(`${leg.id}: ${refused.message}`);
      lastErr = refused;
      continue;
    }
    if (blocked) {
      noteHealth(leg.id, blocked);
      failures.push(`${leg.id}: ${blocked.message}`);
      return { failures, notes, lastErr: blocked, skipped: false, budget: true, quotaUntil: blocked.details.retryAfter };
    }
    let sent = false;
    try {
      // groq-cf leg: the account ID (Cloudflare) is read and checked first; an odd one stops here, before the token is read.
      const baseUrl = await legBaseUrl(leg, secrets);
      assertProviderHost(leg, `${baseUrl.replace(/\/$/, '')}/chat/completions`);
      // Only this leg's own key is sent, and only to this leg's own host.
      const apiKey = await secrets.get(leg.secretName);
      call.beforeSend();
      sent = true;
      attempts += 1;
      // The budget left now (reading the key took a moment too).
      const result = await recorded(call, leg.id, () => openaiCompatibleStructured({ baseUrl, apiKey, model, system, user, schema, timeoutMs: Math.max(1, legTimeLeft(leg, startedAt, clock())), jsonMode: leg.jsonMode, maxTokens: leg.maxOutputTokensByModel?.[model] ?? leg.maxOutputTokens, legQuota: true, now: clock, beforeRetry: call.beforeSend, redirect: leg.noRedirect ? 'error' : null, redact: leg.accountIdSecret ? [legAccountId(leg, baseUrl)] : [] }));
      legBudgetSettle(db, leg, model, result.usage, reserved, clock()); // the reserved worst case becomes the real usage
      recordSuccess(leg.id);
      noteHealth(leg.id);
      // Free legs are $0 (OpenRouter ":free" ids, AgentRouter's credits are not money), so assertBudget never blocks them.
      recordCost(db, settings, { provider: leg.id, operation, model: result.model ?? model, units: result.usage, estimatedUsd: 0, actualUsd: 0, jobId, contentId });
      if (settings.ai.cacheResponses) {
        db.run('INSERT OR REPLACE INTO ai_cache (key, provider, model, response_json, created_at) VALUES (?, ?, ?, ?, ?)', cacheKey, leg.id, result.model ?? model, JSON.stringify(result.data), nowIso());
      }
      return { answer: { data: result.data, provider: leg.id, model: result.model ?? model, cached: false, usd: 0, jsonRepaired: result.repaired === true } };
    } catch (err) {
      // Provider reported usage before failing (e.g. bad schema match): record the cost so it is not lost.
      if (err.usage && (err.usage.inputTokens > 0 || err.usage.outputTokens > 0)) {
        recordCost(db, settings, { provider: leg.id, operation, model: err.responseModel ?? model, units: err.usage, estimatedUsd: 0, actualUsd: 0, jobId, contentId });
      }
      // A setup error: nothing reached the network, so the claimed call is given back. After a sent request the reservation stays unless the
      // error carries usage numbers (a timeout, a dropped connection, a 5xx or a 429 counts as the worst case).
      if (!sent) legBudgetRelease(db, leg.id, reserved, clock());
      else if (err.usage) legBudgetSettle(db, leg, model, err.usage, reserved, clock());
      if (err instanceof Stopped) throw err;
      if (err.code === 'ai_quota') { quotaHits += 1; quotaUntil = err.details?.retryAfter ?? quotaUntil; }
      fault = fault || isProviderFault(err);
      noteHealth(leg.id, err);
      lastErr = err;
      failures.push(`${leg.id} ${model}: ${String(err.message).slice(0, 160)}`);
      // Another model of the same provider can help only when this one is busy, limited or retired.
      if (!(err.status === 404 || err.retryable || err.code === 'ai_rate_limited')) break;
    }
  }
  if (fault) recordFailure(leg.id);
  // groq-cf leg: every request of this leg said its day is spent: remember it (no more requests until the reset) and report the reset time.
  const spentUntil = attempts > 0 && quotaHits === attempts ? (legBudgetSpend(db, leg.id, quotaUntil, clock()) ?? quotaUntil) : null;
  return { failures, notes, lastErr, skipped: false, quotaUntil: spentUntil };
}

/** No leg may take this call: say why (a private call and only a public-only relay's key), or that none is set up. */
function noLegError(settings, secrets, { first, privacyClass }) {
  const refused = privacyClass === PRIVACY.PRIVATE ? legsRefusedForPrivacy(settings, secrets, first) : [];
  if (refused.length) {
    return new AppError('egress_blocked',
      `${refused.map((p) => p.label).join(', ')} only gets public work, and this AI call is private: it was not sent, and no other free AI key is stored`,
      { status: 412, hint: 'Setup → Secrets: add the free Gemini or OpenRouter key for private work (comments, your requests, AI Edit).' });
  }
  // The order holds only an AI that is closed: say that. Nothing was chosen in its place.
  if (orderIsClosed(settings.ai.fallbackChain)) {
    return new MissingRequirementError('GitHub closed GitHub Models, the only AI in your free order, so nothing was sent',
      'Settings → AI: change the free order, for example to gemini, and save its key in Setup → Secrets.');
  }
  // A key stored for a leg the app no longer calls (AgentRouter: its terms forbid content work) is not an AI.
  const off = PROVIDERS.filter((p) => !isAppLeg(p.id) && !p.closed && secrets?.has?.(p.secretName));
  if (off.length) {
    return new MissingRequirementError(
      `${off.map((p) => p.name).join(', ')} is off for the app (its terms forbid content work), and no other free AI key is stored`,
      'Setup → Secrets: add the free Gemini key (aistudio.google.com) or an OpenRouter key (free models only).'
    );
  }
  if (PROVIDERS.some((p) => p.closed && secrets?.has?.(p.secretName))) {
    return new MissingRequirementError('GitHub closed GitHub Models, so its old token is not used, and no other free AI key is stored',
      'Setup → Secrets: add the free Gemini key (aistudio.google.com) or an OpenRouter key (free models only).');
  }
  // groq-cf leg: a Cloudflare token without its account ID is not an AI yet.
  const half = PROVIDERS.filter((p) => isAppLeg(p.id) && p.accountIdSecret && secrets?.has?.(p.secretName) && !secrets.has(p.accountIdSecret));
  if (half.length) {
    return new MissingRequirementError(`${half.map((p) => p.name).join(', ')} needs its account ID too, and no other free AI key is stored`,
      'Setup → Secrets: paste the Cloudflare account ID next to the API token.');
  }
  return new MissingRequirementError(
    'No AI provider is configured',
    'Choose Anthropic or an OpenAI-compatible provider in Setup → AI, or paste a free Gemini API key (from aistudio.google.com) in Setup → Secrets.'
  );
}

/**
 * Try each available free leg in order (the task's own pick first). Returns the first successful result, recording
 * cost at rate 0. If all fail (or none are configured), rethrows originalError so the primary provider's friendly
 * message reaches the UI.
 */
async function tryFreeFallbacks({ originalError, primaryPaused = false, first = null, ...call }) {
  const { settings, secrets, privacyClass } = call;
  const fallbacks = availableFallbacks(settings, secrets, { privacyClass, first });
  const pickLeg = first ? fallbacks.find((p) => p.id === first) ?? null : null;
  if (!fallbacks.length) {
    if (first) notePick(call, { first, pickLeg, pickTry: null, answer: null, ms: null });
    if (originalError) throw originalError;
    throw noLegError(settings, secrets, { first, privacyClass });
  }

  let lastErr = originalError;
  const failures = [];
  const notes = [];
  let pickTry = null;
  let pickMs = null;
  let transientErr = null; // groq-cf leg: the last leg error that is not a spent day (a busy or failing leg may answer in minutes)
  const spentTimes = []; // groq-cf leg: each tried leg's "day spent until" (null = it failed for another reason, or was skipped)
  const loopStartedAt = (call.now ?? Date.now)();
  const deadlineMs = settings.ai.callDeadlineMs ?? DEFAULT_CALL_DEADLINE_MS;
  const triedErrs = []; // each tried leg's last request error (a skipped leg adds none)
  for (const leg of fallbacks) {
    const clock = call.now ?? Date.now;
    const startedAt = clock();
    // One slow hour must not become 10+ minutes of legs timing out one after another: the whole fallback round has a limit.
    const remaining = deadlineMs - (startedAt - loopStartedAt);
    if (remaining < LEG_MIN_MODEL_MS) {
      notes.push(`ai: the ${Math.round(deadlineMs / 1000)} s time limit for this call was reached before ${leg.name}`);
      break;
    }
    const tried = await tryLeg(remaining < leg.timeoutMs ? { ...leg, timeoutMs: remaining } : leg, call);
    if (leg === pickLeg) {
      pickTry = tried;
      pickMs = clock() - startedAt;
    }
    if (tried.answer) {
      if (!first) return tried.answer;
      return { ...tried.answer, picked: first, note: notePick(call, { first, pickLeg, pickTry, answer: tried.answer, ms: pickMs }) };
    }
    failures.push(...tried.failures);
    notes.push(...tried.notes);
    lastErr = tried.lastErr ?? lastErr;
    if (tried.lastErr) triedErrs.push(tried.lastErr);
    spentTimes.push(tried.quotaUntil ?? null);
    // A leg that was not spent (busy, failing, skipped by its circuit, refused with only notes, or spent on some models only) may answer in minutes.
    if (!tried.quotaUntil) {
      transientErr = tried.lastErr && tried.lastErr.code !== 'ai_quota' ? tried.lastErr
        : new AppError('ai_unavailable', `${leg.name}: ${tried.notes.at(-1) ?? tried.failures.at(-1) ?? 'not available right now'}`, { status: 503, retryable: true, hint: 'Try again in a few minutes.' });
    }
  }
  // The wall (the job waits for the reset) only when EVERY tried leg is spent: the earliest reset is when one can answer again.
  const spentUntil = spentTimes.length && spentTimes.every(Boolean) ? spentTimes.reduce((a, b) => (Date.parse(a) <= Date.parse(b) ? a : b)) : null;
  if (first) notePick(call, { first, pickLeg, pickTry, answer: null, ms: pickMs });
  // Every request that was sent died on DNS / no route (and the main AI did too): this PC is offline, not "every AI is down".
  // The error is marked so the script job waits for the connection instead of burning its attempts.
  const networkDown = triedErrs.length > 0 && triedErrs.every((e) => e?.details?.network === true) && (!originalError || originalError.details?.network === true);
  try {
    return throwAllFailed({ originalError, primaryPaused, lastErr, spentUntil, transientErr, failures: [...notes, ...failures], appMadeNotes: notes.length > 0, picked: Boolean(first) });
  } catch (err) {
    // The flag on the thrown error must say what happened overall, not what the last leg's request did: set it when the whole round
    // was offline, remove it when another leg got a real answer (a 503, a 429) so the job does not wait for a connection that is up.
    if (!(err instanceof AppError) || (err.details?.network === true) === networkDown) throw err;
    const details = { ...(err.details ?? {}) };
    if (networkDown) details.network = true; else delete details.network;
    throw new AppError(err.code, err.message, { status: err.status, hint: err.hint, retryable: err.retryable, details: Object.keys(details).length ? details : null });
  }
}

/**
 * A per-task pick's outcome: one row in ai_task_calls (the Setup → AI scoreboard counts a busy pick as its failure) and,
 * when another AI answered, a Hinglish note in the job ("OpenRouter busy tha (503), is baar Gemini se bana"). Returns
 * the note (or null).
 */
function notePick(call, { first, pickLeg, pickTry, answer, ms }) {
  // The pick's own cached answer is not a call; a fallback's cached answer still means the pick failed.
  if (answer?.cached && answer.provider === first) return null;
  const { db, task, jobId } = call;
  const pick = providerById(first);
  const out = legOutcome({ pick, pickLeg, pickTry, answer, unavailable: pickLeg ? null : unavailableKind(pick, call) });
  db.run('INSERT INTO ai_task_calls (task, picked, answered, outcome, reason, ms, at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    task, first, answer?.provider ?? null, out.outcome, out.reason, ms, nowIso());
  const note = pickNote({ pick, answer: answer ? providerById(answer.provider) : null, outcome: out });
  if (note && jobId) addEvent(db, jobId, 'warn', note);
  return note;
}

function throwAllFailed({ originalError, primaryPaused, lastErr: lastTried, spentUntil = null, transientErr = null, failures, appMadeNotes, picked = false }) {
  // groq-cf leg: the last leg's spent day must not hide an earlier leg's transient failure (the job would wait for 00:00 UTC instead of
  // retrying in minutes): a spent day is the error only when EVERY tried leg was spent.
  const lastErr = lastTried?.code === 'ai_quota' && !spentUntil && transientErr ? transientErr : lastTried;
  // The main AI was skipped (paused): what failed now is the fallback, so its code decides retries
  // and what the UI says (a busy Gemini is not "add credit").
  const wall = quotaWall(originalError, spentUntil);
  if (primaryPaused && failures.length) {
    throw new AppError(lastErr?.code ?? 'ai_unavailable', `The free fallback failed — ${failures.join('; ')}. (Main AI skipped meanwhile: ${originalError.message})`,
      { status: lastErr?.status ?? 503, retryable: Boolean(lastErr?.retryable), details: wall ? { retryAfter: wall } : null, hint: 'Try again later if the model is busy, or pick another model in Setup → AI.' });
  }
  // All fallbacks exhausted: keep the primary error's code (the UI and retries depend on it), but say
  // why the free fallback failed too — "paste your Gemini key" is wrong advice when the key is there.
  // Build and throw a NEW error; never write into a received object.
  if (originalError && failures.length) {
    throw new AppError(
      wall ? 'ai_quota' : originalError.code,
      `${originalError.message}. The free fallback also failed — ${failures.join('; ')}`,
      {
        status: originalError.status ?? 402,
        retryable: Boolean(originalError.retryable),
        details: wall ? { retryAfter: wall } : null,
        hint: wall
          ? 'The main AI has no credit and the free fallback\'s daily quota is spent; the script waits for the reset by itself.'
          : 'The free key is stored, but its model call failed (reason above). Check Setup → AI → free fallback model, or try again later if the model is busy.',
      }
    );
  }
  if (originalError) throw originalError;
  // Every leg was skipped or refused before a request: nothing else describes what happened.
  if (!lastErr) throw new AppError('ai_unavailable', `No free AI could answer — ${failures.join('; ')}`, { status: 503, retryable: true, hint: 'Try again in a few minutes.' });
  // A skipped leg or a refused model is not in the last request's error: add them, keeping its code for retries. A
  // per-task pick and its fallbacks all failing names each leg (25 Oct: only the last 503 reached him).
  if (appMadeNotes || (picked && failures.length > 1)) {
    throw new AppError(lastErr.code ?? 'ai_unavailable', `${lastErr.message} — every free AI failed: ${failures.join('; ')}`,
      { status: lastErr.status ?? 503, retryable: Boolean(lastErr.retryable), details: lastErr.details ?? null, hint: lastErr.hint ?? null });
  }
  throw lastErr;
}

/** The main AI's own request (Anthropic, Gemini as the main AI, or an OpenAI-compatible server). */
async function askMainAi({ provider, model, effort, secrets, settings, system, user, schema, beforeSend }) {
  if (provider === 'anthropic') {
    const apiKey = await secrets.get('anthropic_api_key');
    if (!apiKey) throw new MissingRequirementError('The Anthropic API key is not set', 'Add it in Setup → Secrets (stored encrypted with Windows DPAPI).');
    const a = settings.ai.anthropic;
    return anthropicStructured({ apiKey, model: a.model, effort, maxTokens: a.maxTokens, system, user, schema, fallbacks: a.fallbacks, beforeSend });
  }
  if (provider === 'gemini') {
    const apiKey = await secrets.get('gemini_api_key');
    if (!apiKey) throw new MissingRequirementError('The Gemini API key is not set', 'Add it in Setup → Secrets (from aistudio.google.com → Get API key).');
    beforeSend();
    return openaiCompatibleStructured({ baseUrl: GEMINI_OPENAI_BASE, apiKey, model, system, user, schema, beforeRetry: beforeSend });
  }
  const o = settings.ai.openaiCompatible;
  checkBaseUrlChange(o.baseUrl);                             // the stored host is checked before the key leaves this PC
  const apiKey = await secrets.get('openai_api_key');
  beforeSend();
  return openaiCompatibleStructured({ baseUrl: o.baseUrl, apiKey, model: o.model, system, user, schema, beforeRetry: beforeSend });
}

/**
 * Run a structured AI call under the configured provider.
 * If the primary provider has no credit, is rate-limited, or is unreachable, the call is retried
 * automatically on each free leg whose secret is stored, in Settings → AI's fallback order. A task with its own pick
 * in Settings → AI goes to that free leg first (then the order) and skips the main AI.
 * privacyClass: 'public' only for a prompt built from public facts (src/ai/egress-guard.js); anything else is private,
 * and a private call never reaches a public-only relay (AgentRouter).
 * A busy pick falls back to the rest of the order; the answer then says who answered, `picked` and his `note`.
 * `now` is the clock for a leg's time budget (tests pass a fake one).
 * A call that carries the words of his recording goes only where he was told they go (src/content/his-words.js); `toldNow`: the files that
 * the press behind this call told him about. `check` throws when the call may no longer be made (the video it is about changed): it runs, with
 * the question about his words, right before every request.
 * @returns {{data, provider, model, cached, usd, jsonRepaired?, picked?, note?}}
 */
export const structuredCall = (args) => orItsReason(askAi(args));

async function askAi({ db, secrets, settings: asked, task, system, user, schema, schemaName, effort = null, jobId = null, contentId = null, privacyClass = null, now = Date.now, fresh = false, toldNow = [], check = null }) {
  const settings = settingsForHisWords({ db, settings: asked, task, contentId, toldNow });
  // Feedback text never goes to any AI; then the call's privacy class decides which free legs may get it.
  assertNoFeedbackText(system, user);
  const beforeSend = guardOf({ db, asked, settings, task, contentId, toldNow, check });
  const call = { db, secrets, settings, task, system, user, schema, schemaName, jobId, contentId, now, fresh, beforeSend, privacyClass: resolvePrivacyClass({ task, privacyClass, system, user }) };
  const { provider, model } = describeProvider(settings);

  // Explicit local mode takes priority over per-task cloud picks and fallback chains.
  // There is no catch-and-forward path: failure stays on this PC.
  if (provider === 'local') {
    const origin = localAiOrigin(settings.ai.local.baseUrl);
    const cacheKey = sha256(canonicalJson({ provider, origin, model, system, user, schemaName, local: settings.ai.local }));
    const cached = cachedAnswer(call, { id: provider }, model, cacheKey);
    if (cached) return cached;
    beforeSend();
    let result;
    try { result = await recorded(call, provider, () => localStructured({ settings, model, system, user, schema })); }
    catch (err) { noteHealth(provider, err); throw err; }
    noteHealth(provider);
    recordCost(db, settings, { provider, operation: task, model, units: result.usage, estimatedUsd: 0, actualUsd: 0, jobId, contentId });
    if (settings.ai.cacheResponses) db.run('INSERT OR REPLACE INTO ai_cache (key, provider, model, response_json, created_at) VALUES (?, ?, ?, ?, ?)', cacheKey, provider, model, JSON.stringify(result.data), nowIso());
    return { data: result.data, provider, model, cached: false, usd: 0 };
  }

  const pick = taskPick(settings, task);
  if (pick) return tryFreeFallbacks({ ...call, originalError: null, first: pick });

  // No primary provider: go straight to free fallbacks (if enabled).
  if (provider === 'template') {
    if (!settings.ai.freeFallbacks) {
      throw new MissingRequirementError('No AI provider is configured', 'Choose Anthropic or an OpenAI-compatible provider in Setup → AI, or use template drafts.');
    }
    return tryFreeFallbacks({ ...call, originalError: null });
  }
  // The main AI gets private work too, so it may never be a public-only relay (not even one set in local-tools.json).
  if (provider === 'openai_compatible') assertMainAiHost(settings.ai.openaiCompatible.baseUrl);

  const useEffort = effort ?? settings.ai.anthropic.effort;
  const cacheKey = sha256(canonicalJson({ provider, model, effort: useEffort, system, user, schemaName }));

  if (settings.ai.cacheResponses && !fresh) {
    const hit = db.get('SELECT response_json FROM ai_cache WHERE key = ?', cacheKey);
    if (hit) {
      const parsed = schema.safeParse(JSON.parse(hit.response_json));
      if (parsed.success) {
        recordCost(db, settings, { provider, operation: `${task} (cached)`, model, estimatedUsd: 0, actualUsd: 0, jobId, contentId, cached: true });
        noteCall(call, provider, now(), null, true);
        return { data: parsed.data, provider, model, cached: true, usd: 0 };
      }
    }
  }

  // Paused primary (same provider and model) and a free fallback to answer: skip the primary.
  const pause = aiPrimaryPause(db);
  if (pause && pause.provider === provider && pause.model === model && settings.ai.freeFallbacks && availableFallbacks(settings, secrets, { privacyClass: call.privacyClass }).length) {
    const paused = new AppError(pause.code ?? 'ai_unavailable', `${pause.reason} (${model} is skipped until ${pause.until}; the free fallback writes meanwhile)`, { status: pause.status ?? 503 });
    return tryFreeFallbacks({ ...call, originalError: paused, primaryPaused: true });
  }

  const estimate = estimateCallUsd(settings, { system, user, task, effort: useEffort });
  assertBudget(db, settings, getOps(db), estimate, `AI ${task}`);

  let result;
  try {
    result = await recorded(call, provider, () => askMainAi({ provider, model, effort: useEffort, secrets, settings, system, user, schema, beforeSend }));
  } catch (err) {
    if (err instanceof Stopped) throw err;
    // Provider reported usage before failing (e.g. bad schema match): record the cost so it is not lost.
    if (err.usage && (err.usage.inputTokens > 0 || err.usage.outputTokens > 0)) {
      try {
        const rate = llmRates(settings, provider, model);
        const actual = llmCost(rate, err.usage.inputTokens, err.usage.outputTokens);
        recordCost(db, settings, { provider, operation: task, model: err.responseModel ?? model, units: err.usage, estimatedUsd: estimate, actualUsd: actual, jobId, contentId });
      } catch { /* rate not configured — skip recording rather than masking the original error */ }
    }
    noteHealth(provider, err);
    // If the primary is unavailable and free fallbacks are on, try them before surfacing the error.
    if (settings.ai.freeFallbacks && isFallbackTrigger(err)) {
      // Pause only when something else can answer: with no fallback the primary is the only hope.
      if (availableFallbacks(settings, secrets, { privacyClass: call.privacyClass }).length) pausePrimary(db, { provider, model }, err);
      return tryFreeFallbacks({ ...call, originalError: err });
    }
    throw err;
  }
  noteHealth(provider);
  if (db.get('SELECT 1 FROM settings WHERE key = ?', PAUSE_KEY)) clearAiPrimaryPause(db); // the primary answers again

  const rate = llmRates(settings, provider, model);
  const actual = llmCost(rate, result.usage.inputTokens, result.usage.outputTokens);
  recordCost(db, settings, { provider, operation: task, model: result.model, units: result.usage, estimatedUsd: estimate, actualUsd: actual, jobId, contentId });
  if (settings.ai.cacheResponses) {
    db.run('INSERT OR REPLACE INTO ai_cache (key, provider, model, response_json, created_at) VALUES (?, ?, ?, ?, ?)', cacheKey, provider, result.model, JSON.stringify(result.data), nowIso());
  }
  return { data: result.data, provider, model: result.model, cached: false, usd: actual };
}

/**
 * One named free AI for an "AI muqabla" result (src/ai/compare.js): its chosen model only (one call, so the plan's
 * call count holds), never the cache (a cached answer is not a fresh result), never another AI. The same guards as
 * every call: no feedback text, the privacy class, its own host, free models only, $0 in the ledger (`operation`).
 * Throws the leg's error, or ai_leg_busy when its circuit is open (a compare shows that as "busy", not a loss).
 */
export async function askOneLeg(providerId, { db, secrets, settings: asked, task, system, user, schema, schemaName, jobId = null, contentId = null, privacyClass = null, now = Date.now, operation = null }) {
  if (asked.ai.provider === 'local') throw new AppError('ai_leg_unavailable', 'Settings says that the AI on this PC does all the work: no other AI is asked', { status: 412 });
  const settings = settingsForHisWords({ db, settings: asked, task, contentId }); // his own words: Google's free AI alone, or nobody
  assertNoFeedbackText(system, user);
  const cls = resolvePrivacyClass({ task, privacyClass, system, user });
  const leg = availableFallbacks(settings, secrets, { privacyClass: cls, first: providerId }).find((p) => p.id === providerId);
  if (!leg) throw new AppError('ai_leg_unavailable', `${providerById(providerId)?.name ?? providerId} cannot take this call (no key, private work, or off for the app)`, { status: 412 });
  const call = { db, secrets, settings: { ...settings, ai: { ...settings.ai, cacheResponses: false } }, task, system, user, schema, schemaName, jobId, contentId, privacyClass: cls, now, costOperation: operation, beforeSend: guardOf({ db, asked, settings, task, contentId }) };
  const tried = await orItsReason(tryLeg({ ...leg, backupModels: [] }, call));
  if (tried.answer) return tried.answer;
  if (tried.lastErr) throw tried.lastErr;
  throw new AppError('ai_leg_busy', tried.notes.join('; ') || `${leg.name} is busy`, { status: 503, retryable: true });
}

// Moved to ./untrusted.js (no imports) so prompt-only modules do not load this file; the names stay exported from here.
export { untrusted, UNTRUSTED_RULE } from './untrusted.js';
