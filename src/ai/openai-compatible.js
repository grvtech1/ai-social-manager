// Adapter for non-Claude providers that expose an OpenAI-compatible /chat/completions API
// (OpenAI, OpenRouter, Groq, or a local Ollama/LM Studio server).
import { z } from 'zod';
import { AppError, IntegrationError, MissingRequirementError } from '../core/errors.js';
import { extractJsonObject, trimOverlongStrings } from './json-repair.js';
import { legDailyQuota } from './leg-quota.js'; // groq-cf leg
import { limitWindowOf } from './failure-class.js';

// Node's fetch dies with a TypeError("fetch failed") whose `cause.code` names the system error: no DNS, no route, connection refused.
// That is THIS PC being offline (just woke up, wifi not back), not a provider fault. A timeout (AbortError) stays a provider fault.
const LOCAL_NETWORK_CODES = new Set(['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'ENETUNREACH', 'EHOSTUNREACH', 'ENETDOWN', 'UND_ERR_CONNECT_TIMEOUT', 'ETIMEDOUT']);
// A refused connection to a server on this PC means that server is not running: it says nothing about the internet.
const refusedHere = (cause) => cause?.code === 'ECONNREFUSED' && (cause.errors ?? [cause]).every((e) => /^(127\.|::1$)/.test(String(e?.address ?? '')));
export const isLocalNetworkFailure = (err) => err?.name !== 'AbortError' && !refusedHere(err?.cause) && LOCAL_NETWORK_CODES.has(err?.cause?.code ?? err?.code);

/** True when the whole answer is one JSON object as sent (no fence, prose or trailing comma to repair). */
function isCleanJsonObject(text) {
  try {
    const v = JSON.parse(String(text).trim());
    return v !== null && typeof v === 'object' && !Array.isArray(v);
  } catch {
    return false;
  }
}

const FREE_HINT ='Go to Setup → Secrets → paste your free Gemini API key (from aistudio.google.com — no card needed); scripts will use it automatically as a fallback. Or add credit to the provider account.';

// ── Gemini quota helpers ─────────────────────────────────────────────────────

// Gemini's free-tier daily quotas reset at midnight America/Los_Angeles.
// Returns the next midnight in that timezone as an ISO-8601 string, handling DST
// by trying both UTC-7 (PDT) and UTC-8 (PST) and verifying with Intl.
function nextGeminiQuotaReset(now = Date.now()) {
  const laDate = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Los_Angeles',
    year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(now);
  const [y, m, d] = laDate.split('-').map(Number);

  // LA is UTC-7 in summer (PDT) and UTC-8 in winter (PST). Midnight LA falls at
  // 07:00 UTC (PDT) or 08:00 UTC (PST). Try both and take the one that shows 00:00.
  for (const offsetH of [7, 8]) {
    const candidate = Date.UTC(y, m - 1, d + 1, offsetH, 0, 0, 0);
    const laHour = Number(new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/Los_Angeles', hour: '2-digit', hour12: false,
    }).format(candidate));
    if (laHour === 0) return new Date(candidate).toISOString();
  }
  // PST offset as a safe fallback (should never be reached for valid dates)
  return new Date(Date.UTC(y, m - 1, d + 1, 8, 0, 0, 0)).toISOString();
}

// Parse a Google protobuf duration string like "60s" or "3600s" into seconds.
function parseDelaySec(str) {
  if (!str || typeof str !== 'string') return null;
  const m = str.match(/^(\d+(?:\.\d+)?)s$/);
  return m ? parseFloat(m[1]) : null;
}

// Classifies a Gemini 429 parsed error object.
// Returns { kind: 'per_minute', delayMs } for a short per-minute limit,
//         { kind: 'daily_quota' } when the day's free quota is spent,
//         or null for non-Gemini 429s or unclassifiable responses.
// `window` ('day' | 'minute' | null) is what the answer itself names, for the stored reason of the failure.
function checkGemini429(parsed, baseUrl) {
  if (!baseUrl.includes('generativelanguage.googleapis.com')) return null;
  const details = parsed.details.filter((d) => d && typeof d === 'object');
  // If there are no Google protobuf details, this is a standard OpenAI-compatible rate-limit
  // error from Gemini's OpenAI endpoint (e.g. rate_limit_exceeded without quota metadata).
  // Return null so throwTooMany handles it as ai_rate_limited, not ai_quota.
  if (!details.length) return null;

  const typed = (name) => details.find((d) => String(d['@type'] ?? '').includes(name));
  const retryInfo = typed('RetryInfo');
  const violations = typed('QuotaFailure')?.violations;
  const list = Array.isArray(violations) ? violations.filter((v) => v && typeof v === 'object') : [];
  // Google names the window in the quota id, CamelCase: "GenerateRequestsPerDayPerProjectPerModel-FreeTier".
  const names = (re) => list.some((v) => re.test(`${v.quotaMetric ?? ''} ${v.quotaId ?? ''}`));
  const delaySec = retryInfo ? parseDelaySec(retryInfo.retryDelay) : null;

  // A spent day wins over a minute limit in the same answer: Google's retryDelay on a daily quota is often a few
  // seconds, and waiting it out only meets the same wall again.
  if (names(/per[_-]?day/i)) return { kind: 'daily_quota', window: 'day' };
  const minute = names(/per[_-]?minute/i);
  if (minute || (delaySec !== null && delaySec <= 60)) {
    return { kind: 'per_minute', window: minute ? 'minute' : null, delayMs: Math.min(MAX_INLINE_WAIT_MS, delaySec !== null ? Math.ceil(delaySec * 1000) : 30_000) };
  }
  // A long delay, or a Gemini 429 that names no window: treat as the day spent (safer than retrying).
  return { kind: 'daily_quota', window: null };
}

// The longest the app waits inside one call for a per-minute limit; a longer wait goes back to the job queue.
const MAX_INLINE_WAIT_MS = 60_000;

/** Waits `ms`, or less when the call's own time limit stops it. */
function abortableDelay(ms, signal) {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => { clearTimeout(timer); resolve(); }, { once: true });
  });
}

// ── HTTP helpers ─────────────────────────────────────────────────────────────

// Tokens that look like an API key (OpenAI/OpenRouter/relay "sk-…", Google "AIza…", GitHub tokens).
const KEY_LIKE = /^(sk-|rk-|AIza|gh[pousr]_|github_pat_)/;

/**
 * The text with the key removed: whole, any 8+ character piece of it (a provider may echo part), or key-like tokens. `hide` is the key,
 * or { key, ids } (groq-cf leg): ids are values to hide whole as [id], e.g. the Cloudflare account ID that sits in the request path.
 */
function redactKey(text, hide) {
  const { key, ids = [] } = typeof hide === 'string' || hide == null ? { key: hide } : hide;
  let whole = key ? String(text ?? '').split(key).join('[key]') : String(text ?? '');
  for (const id of ids) if (id) whole = whole.split(id).join('[id]');
  return whole.replace(/[A-Za-z0-9_-]{8,}/g, (tok) => ((key && key.includes(tok)) || KEY_LIKE.test(tok) ? '[key]' : tok));
}

/** The error object of a refusal body: { error }, Google's [{ error }], or Cloudflare's { errors: [{ code, message }] } (groq-cf leg). */
function errorOf(body) {
  const first = Array.isArray(body) ? body[0] : body;
  const found = first?.error ?? first?.errors?.[0];
  return found && typeof found === 'object' ? found : {};
}

/** What a refusing provider said (OpenAI-style { error: { type, code, message } }), never echoing the key. */
async function refusal(res, apiKey) {
  let error = {};
  try {
    const body = await res.json();
    // Google's OpenAI-compatible endpoint wraps errors in an array: [{ "error": { ... } }].
    error = errorOf(body);
  } catch { /* not JSON */ }
  const said = redactKey(error.message ?? '', apiKey).slice(0, 300);
  return { type: String(error.type ?? ''), code: String(error.code ?? ''), said };
}

// Like refusal() but also returns the Google-style details array.
// Used when we need to parse the 429 body only once for both classification and error throwing.
async function refusal429(res, apiKey) {
  let error = {};
  try {
    error = errorOf(await res.json());
  } catch { /* not JSON */ }
  const said = redactKey(error.message ?? '', apiKey).slice(0, 300);
  return {
    type: String(error.type ?? ''),
    code: String(error.code ?? ''),
    said,
    details: Array.isArray(error.details) ? error.details : [],
  };
}

/**
 * HTTP 429 means two different things (11 Oct: every script job failed on a bare "HTTP 429" and was
 * retried for nothing): no credit left on the account (retrying never helps) or a rate limit (wait).
 * Accepts a pre-parsed body when the response has already been read (to avoid reading twice).
 */
async function throwTooMany(res, baseUrl, apiKey, parsed = null, window = null) {
  const host = new URL(baseUrl).host;
  const { type, code, said } = parsed ?? (await refusal(res, apiKey)); // apiKey: the key, or { key, ids } to hide
  if (code === 'insufficient_quota' || type === 'insufficient_quota') {
    throw new AppError('ai_no_credit', `The AI provider (${host}) has no credit left on this account (insufficient_quota)`, { status: 402, hint: FREE_HINT });
  }
  // a provider's (or proxy's) Retry-After is untrusted: Infinity used to break the queue's date maths
  const ra = Number(res.headers.get('retry-after'));
  const retryAfterSec = Number.isFinite(ra) && ra > 0 ? Math.min(ra, 3600) : null;
  const limited = (err) => Object.assign(err, { limitWindow: window ?? limitWindowOf(said) });
  if (code === 'rate_limit_exceeded' || /rate limit/i.test(said)) {
    throw limited(new AppError('ai_rate_limited', `The AI provider (${host}) hit its rate limit${said ? `: ${said}` : ''}`, {
      status: 429, retryable: true, details: { retryAfterSec }, hint: 'It is retried by itself. A free tier allows only a few requests a minute.',
    }));
  }
  throw limited(new IntegrationError(`Provider returned HTTP 429${said ? `: ${said}` : ''}`, { retryable: true, status: 429, details: { retryAfterSec }, hint: FREE_HINT }));
}

/**
 * jsonMode: send response_format {type: json_object}. Off for providers where not every model supports it (the
 * schema is in the prompt either way, and the answer goes through the JSON repair step).
 * maxTokens: sent as max_tokens when set; left out otherwise (the provider's own limit).
 * legQuota: the caller is a free leg (src/ai/llm.js tryLeg): a spent Groq / Cloudflare day is an ai_quota with its reset time. A main AI
 * that happens to be on Groq keeps the plain rate-limit error (a fallback trigger). `now` is the clock for that reset time.
 * redirect: 'error' makes a redirect stop the request (the Groq and Cloudflare legs: a key must not be forwarded to another host); null keeps
 * fetch's default for every other provider. redact: values to hide whole in error text (the Cloudflare account ID).
 * beforeRetry throws when the request may no longer be sent: things may have changed in the wait before the second try.
 */
export async function openaiCompatibleStructured({ baseUrl, apiKey, model, system, user, schema, timeoutMs = 180_000, jsonMode = true, maxTokens = null, legQuota = false, now = Date.now, redirect = null, redact = [], beforeRetry = null, _delayFn = null }) {
  if (!model) throw new MissingRequirementError('No model is set for the OpenAI-compatible provider', 'Set the model name in Setup → AI.');
  const jsonSchema = z.toJSONSchema(schema);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  // Build fetch parameters once so the inline Gemini per-minute retry can reuse them.
  const fetchUrl = `${baseUrl.replace(/\/$/, '')}/chat/completions`;
  const fetchBody = JSON.stringify({
    model,
    messages: [
      { role: 'system', content: `${system}\n\nReply with a single JSON object that matches this JSON Schema:\n${JSON.stringify(jsonSchema)}` },
      { role: 'user', content: user },
    ],
    ...(jsonMode ? { response_format: { type: 'json_object' } } : {}),
    ...(maxTokens ? { max_tokens: maxTokens } : {}), // groq-cf leg: Workers AI answers at most 256 tokens unless told more
  });
  const fetchHeaders = { 'Content-Type': 'application/json', ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}) };
  const delayFn = _delayFn ?? abortableDelay;
  const hide = { key: apiKey, ids: redact };

  let res;
  try {
    res = await fetch(fetchUrl, { method: 'POST', ...(redirect ? { redirect } : {}), signal: controller.signal, headers: fetchHeaders, body: fetchBody });
  } catch (err) {
    clearTimeout(timer);
    if (redirect === 'error' && /redirect/i.test(`${err?.message ?? ''} ${err?.cause?.message ?? ''}`)) {
      throw new IntegrationError(`The AI provider (${new URL(baseUrl).host}) answered with a redirect, so the request was stopped: the key is never sent to another address`, { retryable: false, hint: 'Nothing was sent anywhere else. Check that the provider address has not changed.' });
    }
    throw Object.assign(new IntegrationError(`Could not reach ${new URL(baseUrl).host}: ${err?.name === 'AbortError' ? 'timeout' : redactKey(err?.message, hide)}`, { retryable: true, ...(isLocalNetworkFailure(err) ? { details: { network: true } } : {}) }), { timedOut: err?.name === 'AbortError' });
  }
  // Timer remains active — it will fire and abort any stalled body read below.
  try {
    if (res.status === 401 || res.status === 403) throw new MissingRequirementError('The provider rejected the API key', 'Update it in Setup → Secrets.');
    if (res.status === 429) {
      // Read the body once and use it for both Gemini classification and error throwing.
      const parsed = await refusal429(res, hide);
      const geminiAction = checkGemini429(parsed, baseUrl);

      if (geminiAction?.kind === 'per_minute') {
        // Short per-minute delay: wait and retry once inline rather than failing the job.
        await delayFn(geminiAction.delayMs, controller.signal);
        const cutShort = controller.signal.aborted; // the call's own time ran out while it waited: the limit is the reason, not a slow answer
        beforeRetry?.();
        try {
          res = await fetch(fetchUrl, { method: 'POST', ...(redirect ? { redirect } : {}), signal: controller.signal, headers: fetchHeaders, body: fetchBody });
        } catch (err) {
          const failed = new IntegrationError(`Could not reach ${new URL(baseUrl).host}: ${err?.name === 'AbortError' ? 'timeout' : redactKey(err?.message, hide)}`, { retryable: true, ...(isLocalNetworkFailure(err) ? { details: { network: true } } : {}) });
          throw Object.assign(failed, cutShort ? { limitWindow: geminiAction.window } : { timedOut: err?.name === 'AbortError' });
        }
        if (res.status === 429) {
          // Still throttled after the inline retry: throw normally (job queue handles backoff).
          await throwTooMany(res, baseUrl, hide, null, geminiAction.window);
        }
        if (res.status === 401 || res.status === 403) throw new MissingRequirementError('The provider rejected the API key', 'Update it in Setup → Secrets.');
        // Any other non-200 falls through to the checks below.
      } else if (geminiAction?.kind === 'daily_quota') {
        // Daily free-tier quota spent: tell the caller when to retry (next midnight LA).
        const host = new URL(baseUrl).host;
        throw Object.assign(new AppError('ai_quota', `The AI provider (${host}) free daily quota is spent for today`, {
          status: 429,
          retryable: true,
          details: { retryAfter: nextGeminiQuotaReset() },
          hint: 'The free Gemini quota resets at midnight Pacific time. The script job will retry automatically.',
        }), { limitWindow: geminiAction.window });
      } else {
        // Non-Gemini 429 or unclassifiable: use the already-parsed body.
        const spentDay = legQuota ? legDailyQuota(parsed, baseUrl, res.headers.get('retry-after'), now()) : null; // groq-cf leg: a spent free day is a quota
        if (spentDay) throw Object.assign(spentDay, { limitWindow: 'day' });
        await throwTooMany(res, baseUrl, hide, parsed);
      }
    }
    if (res.status >= 500) {
      const { said } = await refusal(res, hide);
      throw new IntegrationError(`Provider returned HTTP ${res.status}${said ? `: ${said}` : ''}`, { retryable: true, status: res.status });
    }
    if (!res.ok) {
      const { said } = await refusal(res, hide);
      throw new IntegrationError(`Provider returned HTTP ${res.status}${said ? `: ${said}` : ''}`, { status: res.status });
    }
    // Race the body read against the abort signal so a server that sends headers but never
    // finishes the body is killed at the same deadline as the initial connect.
    let body;
    try {
      // The race is also what handles res.json()'s late rejection after the deadline wins: keep it.
      body = await Promise.race([
        res.json(),
        new Promise((_, reject) => {
          if (controller.signal.aborted) { reject(new DOMException('timeout', 'AbortError')); return; }
          controller.signal.addEventListener('abort', () => reject(new DOMException('timeout', 'AbortError')), { once: true });
        }),
      ]);
    } catch (err) {
      if (err?.name === 'AbortError') {
        throw Object.assign(new IntegrationError(`Could not reach ${new URL(baseUrl).host}: timeout`, { retryable: true }), { timedOut: true });
      }
      // res.json() itself threw a parse error — body was not valid JSON at all.
      const badErr = new AppError('ai_bad_output', 'The AI response was not valid JSON', { retryable: true });
      badErr.usage = { inputTokens: 0, outputTokens: 0 };
      badErr.responseModel = model;
      throw badErr;
    }
    const usage = { inputTokens: body.usage?.prompt_tokens ?? 0, outputTokens: body.usage?.completion_tokens ?? 0 };
    const text = body?.choices?.[0]?.message?.content ?? '';
    // A blocked answer arrives as an unusable one (retried the same way); the stored reason says it was refused.
    const blocked = body?.choices?.[0]?.finish_reason === 'content_filter' || Boolean(body?.choices?.[0]?.message?.refusal);
    // Fences, prose, {placeholders} and trailing commas around the object are repaired (src/ai/json-repair.js).
    const json = extractJsonObject(text);
    if (json === null) {
      const parseErr = new AppError('ai_bad_output', 'The AI response was not valid JSON', { retryable: true });
      parseErr.refused = blocked;
      // The provider billed these tokens even though the answer was unusable: record them.
      parseErr.usage = usage;
      parseErr.responseModel = body.model ?? model;
      throw parseErr;
    }
    let parsed = schema.safeParse(json);
    let trimmed = false;
    if (!parsed.success) {
      // An over-long explanatory field (rationale, whatChanged...) is cut to its limit instead of failing the whole job; spoken text never is.
      const cut = trimOverlongStrings(json, parsed.error.issues);
      const again = cut.changed.length ? schema.safeParse(cut.value) : null;
      if (again?.success) { parsed = again; trimmed = true; }
    }
    if (!parsed.success) {
      const first = parsed.error.issues.slice(0, 3).map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
      const schemaErr = new AppError('ai_bad_output', `The AI response did not match the expected structure (${first})`, { retryable: true });
      schemaErr.usage = usage;
      schemaErr.responseModel = body.model ?? model;
      schemaErr.refused = blocked;
      throw schemaErr;
    }
    return {
      data: parsed.data,
      model: body.model ?? model,
      usage,
      // false = the answer was one clean JSON object; true = it parsed only after the repair step (AI muqabla shows it).
      repaired: trimmed || !isCleanJsonObject(text),
    };
  } catch (err) {
    if (err && typeof err === 'object') err.httpStatus ??= res.status; // of the answer that arrived
    throw err;
  } finally {
    clearTimeout(timer);
  }
}
