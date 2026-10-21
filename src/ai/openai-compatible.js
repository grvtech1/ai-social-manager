// Adapter for non-Claude providers that expose an OpenAI-compatible /chat/completions API
// (OpenAI, OpenRouter, Groq, or a local Ollama/LM Studio server).
import { z } from 'zod';
import { AppError, IntegrationError, MissingRequirementError } from '../core/errors.js';

const FREE_HINT = 'Go to Setup → Secrets → paste your free Gemini API key (from aistudio.google.com — no card needed); scripts will use it automatically as a fallback. Or add credit to the provider account.';

/** What a refusing provider said (OpenAI-style { error: { type, code, message } }), never echoing the key. */
async function refusal(res, apiKey) {
  let error = {};
  try {
    const body = await res.json();
    // Google's OpenAI-compatible endpoint wraps errors in an array: [{ "error": { ... } }].
    error = (Array.isArray(body) ? body[0] : body)?.error ?? {};
  } catch { /* not JSON */ }
  const said = String(error.message ?? '').split(apiKey || '\u0000').join('[key]').slice(0, 300);
  return { type: String(error.type ?? ''), code: String(error.code ?? ''), said };
}

/**
 * HTTP 429 means two different things (11 Oct: every script job failed on a bare "HTTP 429" and was
 * retried for nothing): no credit left on the account (retrying never helps) or a rate limit (wait).
 */
async function throwTooMany(res, baseUrl, apiKey) {
  const host = new URL(baseUrl).host;
  const { type, code, said } = await refusal(res, apiKey);
  if (code === 'insufficient_quota' || type === 'insufficient_quota') {
    throw new AppError('ai_no_credit', `The AI provider (${host}) has no credit left on this account (insufficient_quota)`, { status: 402, hint: FREE_HINT });
  }
  // a provider's (or proxy's) Retry-After is untrusted: Infinity used to break the queue's date maths
  const ra = Number(res.headers.get('retry-after'));
  const retryAfterSec = Number.isFinite(ra) && ra > 0 ? Math.min(ra, 3600) : null;
  if (code === 'rate_limit_exceeded' || /rate limit/i.test(said)) {
    throw new AppError('ai_rate_limited', `The AI provider (${host}) hit its rate limit${said ? `: ${said}` : ''}`, {
      status: 429, retryable: true, details: { retryAfterSec }, hint: 'It is retried by itself. A free tier allows only a few requests a minute.',
    });
  }
  throw new IntegrationError(`Provider returned HTTP 429${said ? `: ${said}` : ''}`, { retryable: true, status: 429, details: { retryAfterSec }, hint: FREE_HINT });
}

export async function openaiCompatibleStructured({ baseUrl, apiKey, model, system, user, schema, timeoutMs = 180_000 }) {
  if (!model) throw new MissingRequirementError('No model is set for the OpenAI-compatible provider', 'Set the model name in Setup → AI.');
  const jsonSchema = z.toJSONSchema(schema);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let res;
  try {
    res = await fetch(`${baseUrl.replace(/\/$/, '')}/chat/completions`, {
      method: 'POST',
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json', ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}) },
      body: JSON.stringify({
        model,
        messages: [
          { role: 'system', content: `${system}\n\nReply with a single JSON object that matches this JSON Schema:\n${JSON.stringify(jsonSchema)}` },
          { role: 'user', content: user },
        ],
        response_format: { type: 'json_object' },
      }),
    });
  } catch (err) {
    clearTimeout(timer);
    throw new IntegrationError(`Could not reach ${new URL(baseUrl).host}: ${err?.name === 'AbortError' ? 'timeout' : err?.message}`, { retryable: true });
  }
  // Timer remains active — it will fire and abort any stalled body read below.
  try {
    if (res.status === 401 || res.status === 403) throw new MissingRequirementError('The provider rejected the API key', 'Update it in Setup → Secrets.');
    if (res.status === 429) await throwTooMany(res, baseUrl, apiKey);
    if (res.status >= 500) {
      const { said } = await refusal(res, apiKey);
      throw new IntegrationError(`Provider returned HTTP ${res.status}${said ? `: ${said}` : ''}`, { retryable: true, status: res.status });
    }
    if (!res.ok) {
      const { said } = await refusal(res, apiKey);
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
        throw new IntegrationError(`Could not reach ${new URL(baseUrl).host}: timeout`, { retryable: true });
      }
      // res.json() itself threw a parse error — body was not valid JSON at all.
      const badErr = new AppError('ai_bad_output', 'The AI response was not valid JSON', { retryable: true });
      badErr.usage = { inputTokens: 0, outputTokens: 0 };
      badErr.responseModel = model;
      throw badErr;
    }
    const usage = { inputTokens: body.usage?.prompt_tokens ?? 0, outputTokens: body.usage?.completion_tokens ?? 0 };
    const text = body?.choices?.[0]?.message?.content ?? '';
    let json;
    try {
      json = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
    } catch {
      const parseErr = new AppError('ai_bad_output', 'The AI response was not valid JSON', { retryable: true });
      // The provider billed these tokens even though the answer was unusable: record them.
      parseErr.usage = usage;
      parseErr.responseModel = body.model ?? model;
      throw parseErr;
    }
    const parsed = schema.safeParse(json);
    if (!parsed.success) {
      const first = parsed.error.issues.slice(0, 3).map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
      const schemaErr = new AppError('ai_bad_output', `The AI response did not match the expected structure (${first})`, { retryable: true });
      schemaErr.usage = usage;
      schemaErr.responseModel = body.model ?? model;
      throw schemaErr;
    }
    return {
      data: parsed.data,
      model: body.model ?? model,
      usage,
    };
  } finally {
    clearTimeout(timer);
  }
}
