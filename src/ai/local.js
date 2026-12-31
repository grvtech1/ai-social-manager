// Ollama's native API, on this PC only. No key, pull, cloud model or cloud fallback.
// Model installation is a separate, explicit operation outside the dashboard.
import { z } from 'zod';
import { AppError, IntegrationError, MissingRequirementError } from '../core/errors.js';
import { isLocalNetworkFailure } from './openai-compatible.js';

export const LOCAL_MODEL_MAX_BYTES = 3 * 1024 ** 3;
const MODEL_NAME = /^[a-zA-Z0-9][\w./:-]{0,119}$/;
const MAX_RESPONSE_BYTES = 4 * 1024 ** 2;

/** Literal loopback only; normalize localhost without consulting DNS. */
export function localAiOrigin(value) {
  const raw = String(value ?? '');
  if (!/^http:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d{1,5})?\/?$/.test(raw)) {
    throw new AppError('local_ai_address', 'Local AI needs a plain http://127.0.0.1:11434 address on this PC', { status: 422 });
  }
  let url;
  try { url = new URL(raw); } catch { throw new AppError('local_ai_address', 'Local AI address is invalid', { status: 422 }); }
  if (url.hostname === 'localhost') url.hostname = '127.0.0.1';
  return url.origin;
}

function localName(name) {
  return typeof name === 'string' && MODEL_NAME.test(name) && !/(?:cloud|https?[:/])/i.test(name);
}

async function request(origin, route, { body, signal, fetchImpl }) {
  const res = await fetchImpl(`${origin}${route}`, {
    method: body === undefined ? 'GET' : 'POST',
    redirect: 'error', credentials: 'omit', signal,
    headers: { 'Content-Type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  // Do not echo server error bodies (they can contain a prompt or local paths).
  if (!res.ok) throw Object.assign(new IntegrationError(`Local AI returned HTTP ${res.status}`, { status: res.status }), { httpStatus: res.status });
  let bytes = 0;
  const chunks = [];
  for await (const chunk of res.body) {
    bytes += chunk.byteLength;
    if (bytes > MAX_RESPONSE_BYTES) { await res.body.cancel?.().catch(() => {}); throw new IntegrationError('Local AI response is too large'); }
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw new IntegrationError('Local AI returned invalid JSON'); }
}

function installedModels(body) {
  if (!Array.isArray(body?.models)) throw new IntegrationError('Local AI model list is invalid');
  return body.models.filter((m) => localName(m?.name) && Number.isSafeInteger(m.size) && m.size > 0 && m.size <= LOCAL_MODEL_MAX_BYTES && !m.remote_host && !m.remote_model)
    .map((m) => ({ id: m.name, bytes: m.size, parameters: m.details?.parameter_size ?? null, quantization: m.details?.quantization_level ?? null, price: { inputPerMTok: 0, outputPerMTok: 0 } }));
}

/** Lists existing small local models only. Never installs or loads a model. */
export async function listLocalModels(settings, { fetchImpl = globalThis.fetch, timeoutMs = 3000 } = {}) {
  const origin = localAiOrigin(settings.ai.local.baseUrl);
  try {
    const body = await request(origin, '/api/tags', { signal: AbortSignal.timeout(timeoutMs), fetchImpl });
    const models = installedModels(body);
    return { provider: 'local', keySet: true, source: 'live', ready: models.length > 0, models, note: models.length ? 'Installed on this PC; ₹0. Only local models up to 3 GiB are offered for this 8 GB laptop.' : 'Ollama is running, but no suitable local model is installed. Install a small model separately; nothing is downloaded here.' };
  } catch {
    return { provider: 'local', keySet: true, source: 'unavailable', ready: false, models: [], note: 'Local AI is unavailable. Start Ollama on this PC and install a small model after approving the download. No cloud fallback is used in local mode.' };
  }
}

export async function localStructured({ settings, model, system, user, schema, fetchImpl = globalThis.fetch }) {
  const cfg = settings.ai.local;
  const origin = localAiOrigin(cfg.baseUrl);
  if (!localName(model)) throw new MissingRequirementError('Choose an installed local AI model', 'Setup → AI → Local AI. Cloud model names are not accepted.');
  const jsonSchema = z.toJSONSchema(schema);
  const messages = [
    { role: 'system', content: `${system}\nReturn one JSON object matching this schema:\n${JSON.stringify(jsonSchema)}` },
    { role: 'user', content: user },
  ];
  // Conservative heuristic, not a tokenizer: refuse a likely overfull context rather than silently truncate sources.
  const inputEstimate = Math.ceil(JSON.stringify(messages).length / 2.5);
  if (inputEstimate + cfg.maxOutputTokens > cfg.contextTokens) {
    throw new AppError('local_ai_context', 'This prompt is too long for the local model context', { status: 422, hint: 'Use fewer sources or a shorter script for local AI. The app does not silently drop source text.' });
  }
  const signal = AbortSignal.timeout(cfg.timeoutSeconds * 1000);
  try {
    const tags = installedModels(await request(origin, '/api/tags', { signal, fetchImpl }));
    if (!tags.some((m) => m.id === model)) throw new MissingRequirementError('The chosen small local model is not installed', 'Setup → AI → refresh the local model list. Models over 3 GiB and cloud models are excluded.');
    // A locally listed tag can be an Ollama cloud alias. Ask for metadata before sending ANY prompt.
    const info = await request(origin, '/api/show', { body: { model }, signal, fetchImpl });
    if (info.remote_host || info.remote_model || !info.model_info || !Object.keys(info.model_info).length || !info.capabilities?.includes('completion')) {
      throw new AppError('local_ai_model', 'This model is remote or is not a verified local text model', { status: 412 });
    }
    const out = await request(origin, '/api/chat', {
      body: { model, messages, stream: false, think: false, format: jsonSchema, keep_alive: 0,
        options: { num_ctx: cfg.contextTokens, num_predict: cfg.maxOutputTokens, num_thread: cfg.threads, num_gpu: 0, temperature: 0.3 } },
      signal, fetchImpl,
    });
    if (!out.done || out.done_reason === 'length') throw new AppError('ai_bad_output', 'Local AI stopped before finishing its answer', { status: 422 });
    let data;
    try { data = JSON.parse(out.message?.content); } catch { throw new AppError('ai_bad_output', 'Local AI did not return a JSON object', { status: 422 }); }
    const parsed = schema.safeParse(data);
    if (!parsed.success) throw new AppError('ai_bad_output', 'Local AI answer did not match the required structure', { status: 422 });
    const count = (x) => Number.isSafeInteger(x) && x >= 0 ? x : 0;
    return { data: parsed.data, model, usage: { inputTokens: count(out.prompt_eval_count), outputTokens: count(out.eval_count) } };
  } catch (err) {
    if (err instanceof AppError) throw err;
    const failed = new IntegrationError('Local AI could not finish on this PC', { hint: 'Start Ollama, check the model, or shorten the task. Local mode never sends the prompt to a cloud provider.' });
    throw Object.assign(failed, { timedOut: ['TimeoutError', 'AbortError'].includes(err?.name), offline: isLocalNetworkFailure(err) });
  }
}
