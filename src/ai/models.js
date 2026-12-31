// Which models can the main AI use? Asked live from each provider with your own key (listing models
// costs nothing), so Setup → AI offers only names your key really has: "gpt-6" was set on 12 Oct
// and OpenAI answered 404 because that key does not list it. With no key (or offline) a short
// built-in list is shown instead, marked as such. Keys stay on the server; errors never echo them.
import Anthropic from '@anthropic-ai/sdk';
import { invalid } from '../core/errors.js';
import { checkBaseUrlChange } from '../core/local-tools.js';
import { assertAiNotClosed } from './egress-guard.js';
import { loadPricing } from '../core/costs.js';
import { listLocalModels } from './local.js';

export const GEMINI_OPENAI_BASE = 'https://generativelanguage.googleapis.com/v1beta/openai';
const GEMINI_MODELS_URL = 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000';
const CACHE_MS = 15 * 60_000;
const TIMEOUT_MS = 20_000;

// Shown when the key is missing or the list cannot be fetched (names seen on 12 Oct 2026).
const BUILT_IN = Object.freeze({
  openai: ['gpt-5.5', 'gpt-5.5-pro', 'gpt-5.4', 'gpt-5.4-mini', 'gpt-5.2', 'gpt-5', 'gpt-4.1-mini'],
  // 15 Nov 2026: only free models that are not retired, none below 3.8 Flash (his 11 Nov quality rule). Dropped: 3.7 Flash and 3.5 Flash
  // (Google routes them to 3.8 / 3.6), 2.5 Pro (changes on 1 Dec 2026), 3.1 Pro Preview and pro-latest (no free tier). Source:
  // ai.google.dev/gemini-api/docs/deprecations and /pricing, read 14-15 Nov. With a working key the app shows the key's own live list.
  // Gemini Helium (18 Dec 2026) is listed; the app's own choice stays Hydrogen until the two are compared with his key.
  gemini: ['gemini-helium', 'gemini-4-hydrogen', 'gemini-3.8-flash'],
  anthropic: ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-fable-5-1', 'claude-haiku-4-5'],
});
const SECRET = { openai: 'openai_api_key', gemini: 'gemini_api_key', anthropic: 'anthropic_api_key' };

// Text models only: no audio, image, embedding or realtime ids.
const OPENAI_TEXT = (id) => /^(gpt|o\d|chatgpt)/.test(id) && !/audio|realtime|tts|transcribe|search|image|embedding|instruct|moderation/.test(id);
const GEMINI_TEXT = (m) => m.supportedGenerationMethods?.includes('generateContent') && /^models\/gemini/.test(m.name) && !/image|tts|embedding|transcribe|banana|aqa|robotics|computer-use|live|audio/i.test(m.name);

// Free models newer than the numbered ones whose name carries no version number: they stand first, and Setup says so.
const NEWEST = Object.freeze(['gemini-helium']);

// Newest first: the ones above, then compare the version numbers inside the ids ("gpt-5.5" before "gpt-5.4").
// A dated snapshot (gpt-5-pro-2025-10-06) is a copy of its alias: the date is not a version.
const undated = (id) => id.replace(/-\d{4}-\d{2}-\d{2}$/, '').replace(/-\d{8}$/, '');
const versionKey = (id) => (undated(id).match(/\d+/g) ?? []).map(Number); // each part apart: 3.10 comes after 3.9
function newestFirst(a, b) {
  if (NEWEST.includes(a) !== NEWEST.includes(b)) return NEWEST.includes(a) ? -1 : 1;
  const [x, y] = [versionKey(a), versionKey(b)];
  for (let i = 0; i < Math.max(x.length, y.length); i += 1) if ((y[i] ?? -1) !== (x[i] ?? -1)) return (y[i] ?? -1) - (x[i] ?? -1);
  // Same version: the alias before its dated snapshots, then the shorter (main) name first.
  return undated(a).localeCompare(undated(b)) || a.length - b.length || a.localeCompare(b);
}

const cache = new Map();

async function getJson(url, headers, fetchImpl) {
  const res = await fetchImpl(url, { headers, signal: AbortSignal.timeout(TIMEOUT_MS) });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(body.error?.message ?? `HTTP ${res.status}`), { status: res.status });
  return body;
}

async function liveIds(provider, key, settings, fetchImpl) {
  if (provider === 'openai') {
    const base = settings.ai.openaiCompatible.baseUrl.replace(/\/+$/, '');
    assertAiNotClosed(base);                                     // GitHub Models is closed: never asked
    checkBaseUrlChange(base);                                    // the stored host is checked before the key leaves this PC
    const body = await getJson(`${base}/models`, { Authorization: `Bearer ${key}` }, fetchImpl);
    const ids = (body.data ?? []).map((m) => m.id);
    // Another OpenAI-compatible server (OpenRouter, a local Ollama): its ids follow other patterns.
    return /api\.openai\.com/.test(base) ? ids.filter(OPENAI_TEXT) : ids;
  }
  if (provider === 'gemini') {
    const body = await getJson(GEMINI_MODELS_URL, { 'x-goog-api-key': key }, fetchImpl);
    return (body.models ?? []).filter(GEMINI_TEXT).map((m) => m.name.replace(/^models\//, ''));
  }
  const page = await new Anthropic({ apiKey: key, timeout: TIMEOUT_MS, maxRetries: 1, fetch: fetchImpl }).models.list({ limit: 100 });
  return (page.data ?? []).map((m) => m.id);
}

function priceOf(provider, id, settings) {
  if (provider === 'anthropic') return loadPricing().anthropic?.[id] ?? null;
  if (provider === 'openai') return { inputPerMTok: settings.ai.openaiCompatible.inputPerMTok, outputPerMTok: settings.ai.openaiCompatible.outputPerMTok, yours: true };
  const g = settings.ai.gemini ?? {};
  return g.freeTier === false ? { inputPerMTok: g.inputPerMTok ?? 0, outputPerMTok: g.outputPerMTok ?? 0, yours: true } : { inputPerMTok: 0, outputPerMTok: 0, freeTier: true };
}

/**
 * The models one provider offers your key: { provider, keySet, source: 'live' | 'built-in', models: [{ id, price }], note }.
 * `fetchImpl` is for tests; `refresh` skips the 15-minute cache.
 */
export async function listModels({ provider, secrets, settings, refresh = false, fetchImpl = globalThis.fetch }) {
  if (provider === 'local') return listLocalModels(settings, { fetchImpl });
  if (!Object.hasOwn(SECRET, provider)) throw invalid('provider must be openai, gemini or anthropic');
  const keySet = Boolean(secrets.has?.(SECRET[provider]));
  const shape = (ids, source, note) => ({ provider, keySet, source, note, models: [...new Set(ids)].sort(newestFirst).map((id) => ({ id, price: priceOf(provider, id, settings), ...(NEWEST.includes(id) ? { newest: true } : {}) })) });
  if (!keySet) return shape(BUILT_IN[provider], 'built-in', 'No API key saved for this provider yet (Setup → Secrets): this is the app\'s own list, not your key\'s.');
  const cached = cache.get(provider);
  if (!refresh && cached && Date.now() - cached.at < CACHE_MS) return shape(cached.ids, 'live', cached.note);
  const key = await secrets.get(SECRET[provider]);
  try {
    const ids = await liveIds(provider, key, settings, fetchImpl);
    const note = `${ids.length} models your key can use (asked ${provider === 'anthropic' ? 'Anthropic' : provider === 'gemini' ? 'Google' : 'the provider'} just now).`;
    cache.set(provider, { at: Date.now(), ids, note });
    return shape(ids, 'live', note);
  } catch (err) {
    const reason = String(err.message ?? err).split(key).join('[key]').slice(0, 200);
    return shape(BUILT_IN[provider], 'built-in', `Could not ask the provider (${reason}): showing the app's own list.`);
  }
}

export function clearModelCache() {
  cache.clear();
}
