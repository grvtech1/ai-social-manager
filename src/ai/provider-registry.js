// The free AI providers the app may call as fallback legs, or per task (Settings → AI). Frozen data only.
//
// What each entry says was checked on official pages on 25 Oct 2026 (no call with a key was made):
//   OpenRouter — openrouter.ai/docs/api-reference/authentication: POST https://openrouter.ai/api/v1/chat/completions,
//     "Authorization: Bearer <key>". docs/api-reference/limits: a free variant is an id ending in ":free" (20 requests
//     a minute; 50 a day under $10 of credits bought, 1000 a day above). GET /api/v1/models (public) listed all three
//     ids below at prompt/completion price "0"; only some free models list response_format, so none is sent.
//     docs/features/structured-outputs: json_schema only "for compatible models" (an unsupported model errors).
//   AgentRouter — agentrouter.org/docs/codex.html and /docs/claude-code.html: OpenAI-compatible base URL
//     https://agentrouter.org/v1 (Anthropic-style without /v1); the key is the token from its console. The model list
//     is dynamic ("always check the console list"); a wrong or offline name answers 503. Its public /api/pricing
//     (25 Oct) lists gpt-6.1-sol, gpt-5.6-sol, gpt-6-astra for the default group, endpoint type "openai".
//     NOT confirmed: a /v1/models endpoint, structured-output support, and whether it accepts calls from an app that is
//     not one of its listed coding clients (its FAQ: unsupported clients may get 401 or the "probation" group).
//     Its FAQ also says only CN/EN/FR/DE/RU text is accepted ("400 content blocked"), credits cannot be bought, and
//     Claude/GPT run on a daily pool ("402 Budget pool quota has been exhausted").
//   AgentRouter, 25 Oct later: its Terms of Use (agentrouter.org/docs/terms.html, clause I.7) call anything outside its
//     developer/coding purpose improper use, naming "batch-generating SEO articles, marketing copy, or content-farm-style
//     text" (quota cut or account closed); the app's live call was refused (401/403), and docs/codex.html no longer lists
//     gpt-6.1-sol. So the entry stays (old settings and the Secrets slot still name it) but appUse is false: the app never
//     calls it, it is not a per-task choice and not in a compare.
//   Groq and Cloudflare Workers AI — added 4 Nov 2026 as direct legs (default off: they run only when he adds them to the
//   fallback order or picks them for a public task in Setup → AI). Checked on the official pages that day, no call with a key:
//     Groq — console.groq.com/docs/openai: base URL https://api.groq.com/openai/v1. console.groq.com/docs/rate-limits lists
//     openai/gpt-oss-120b, openai/gpt-oss-20b and qwen/qwen3.8-27b with the same base limits (10 requests/min and 100/day
//     on 27 Dec 2026; it said 30 and 1K on 4 Nov. The token limits, then 8K/min and 200K/day, were not read again); that page does not use the words "Free plan", so a key from a card-less account is
//     his to make sure of (Groq cannot tell the app), which is why only these three ids are allowed. console.groq.com/docs/models
//     lists qwen3.8-27b under Preview models. console.groq.com/docs/structured-outputs: response_format json_object works
//     on all models.
//     Cloudflare — developers.cloudflare.com/workers-ai/configuration/open-ai-compatibility/: base URL
//     https://api.cloudflare.com/client/v4/accounts/{account_id}/ai/v1, "Authorization: Bearer <api token>".
//     .../workers-ai/platform/pricing/: 10,000 Neurons a day free, reset 00:00 UTC, over it "further operations will fail
//     with an error" (a paid account can still be billed: Workers Paid is $0.011 per 1,000 Neurons above the allowance); eight named models (kimi-k2.6, kimi-k2.7-code, glm-5.2, glm-5.3,
//     glm-5.3-flash, deepseek-v4-flash-0731, deepseek-v4.1-flash-1017, deepseek-v4-pro-0813) "require a paid billing method".
//     The allow-list holds only models that page does not name, and the ones whose model page lists text generation.
//     .../workers-ai/features/json-mode/: gpt-oss is not on the JSON-mode list, so no response_format is sent.
//     .../models/gpt-oss-120b/: max_tokens defaults to 256, so this leg sends its own limit.
import { AppError } from '../core/errors.js';

const freezeEntry = (p) => Object.freeze({
  ...p,
  backupModels: Object.freeze([...(p.backupModels ?? [])]),
  ...(p.allowedModels ? { allowedModels: Object.freeze([...p.allowedModels]) } : {}), // groq-cf leg
  ...(p.maxOutputTokensByModel ? { maxOutputTokensByModel: Object.freeze({ ...p.maxOutputTokensByModel }) } : {}),
  ...(p.neuronsPerMillionTokens ? { neuronsPerMillionTokens: Object.freeze(Object.fromEntries(Object.entries(p.neuronsPerMillionTokens).map(([m, r]) => [m, Object.freeze({ ...r })]))) } : {}),
});

/**
 * privacy: 'any' = may get any AI task the app sends; 'public_only' = only calls whose privacy class is 'public'
 * (src/ai/egress-guard.js). relay: a third party that passes every prompt on to someone else's model.
 * jsonMode: send response_format {type: json_object}; false = the JSON comes from the prompt and the repair step.
 * name: the short name in his notes ("OpenRouter busy tha"). appUse: false = never called by the app (offReason says
 * why, in Hinglish, for Setup → AI).
 * groq-cf leg fields: allowedModels = the only model ids that may be sent (a free-plan list, like OpenRouter's ":free"; with
 * freeModelsOnly). optIn = used and listed in a compare only when its key is stored. accountIdSecret = a second Secrets slot
 * the base URL needs ({account_id}); the leg is usable only when both are stored. maxOutputTokens = sent as max_tokens (maxOutputTokensByModel lowers it for one model).
 * noRedirect = the request refuses redirects. neuronsPerMillionTokens = Cloudflare's Neuron rates per model (the app's own daily Neurons cap).
 */
export const PROVIDERS = Object.freeze([
  {
    id: 'gemini',
    name: 'Gemini',
    label: 'Gemini (free key)',
    labelHi: 'Gemini (free key): default',
    secretName: 'gemini_api_key',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai/',
    host: 'generativelanguage.googleapis.com',
    defaultModel: 'gemini-4-hydrogen',
    // Owner decision (13 Nov): Gemini 4 Hydrogen replaces Gemini 3.8 Flash as the Gemini model (Google's own recommended upgrade; it works on the
    // free key). Quality rule from 11 Nov stays: never step below 3.8 Flash. 3.7 is deprecated and Google routes it to 3.8
    // (ai.google.dev/gemini-api/docs/changelog), flash-latest is unpredictable, 3.5 is weaker. The only backup is 3.8 Flash: it matters when the
    // saved model is retired, not allowed (404) or busy, and it is a no-op when 3.8 is already the model.
    backupModels: ['gemini-3.8-flash'],
    modelKey: 'gemini',
    jsonMode: true,
    timeoutMs: 180_000,
    freeModelsOnly: false,
    privacy: 'any',
    relay: false,
    appUse: true,
  },
  {
    id: 'openrouter',
    name: 'OpenRouter',
    label: 'OpenRouter (free models only)',
    labelHi: 'OpenRouter: ":free" models only, $0',
    secretName: 'openrouter_api_key',
    baseUrl: 'https://openrouter.ai/api/v1',
    host: 'openrouter.ai',
    // In the order of their health (OpenRouter's own record, 27 Dec: nemotron-3-ultra 0 % up for a day, the other two 100 %). All three are
    // backups too, so a saved choice of any one still has the other two behind it.
    defaultModel: 'google/gemma-4-31b-it:free',
    backupModels: ['google/gemma-4-31b-it:free', 'nvidia/nemotron-3.5-lightning:free', 'nvidia/nemotron-3-ultra-550b-a55b:free'],
    modelKey: 'openrouter',
    jsonMode: false,
    timeoutMs: 150_000,
    freeModelsOnly: true,
    privacy: 'any',
    relay: false,
    appUse: true,
  },
  // groq-cf leg
  {
    id: 'groq',
    name: 'Groq',
    label: 'Groq (Free plan, public work only)',
    labelHi: 'Groq: Free plan key, no card. Public tasks only.',
    secretName: 'groq_api_key',
    baseUrl: 'https://api.groq.com/openai/v1',
    host: 'api.groq.com',
    defaultModel: 'openai/gpt-oss-120b',
    backupModels: ['openai/gpt-oss-20b', 'qwen/qwen3.8-27b'],
    allowedModels: ['openai/gpt-oss-120b', 'openai/gpt-oss-20b', 'qwen/qwen3.8-27b'],
    noRedirect: true, // the key is never forwarded to another address
    modelKey: 'groq',
    jsonMode: true,
    timeoutMs: 90_000,
    freeModelsOnly: true,
    privacy: 'public_only',
    relay: false,
    appUse: true,
    optIn: true,
  },
  // groq-cf leg
  {
    id: 'cloudflare',
    name: 'Cloudflare',
    label: 'Cloudflare Workers AI (free Neurons, public work only)',
    labelHi: 'Cloudflare Workers AI: 10,000 free Neurons a day. Public tasks only.',
    secretName: 'cloudflare_api_token',
    accountIdSecret: 'cloudflare_account_id',
    baseUrl: 'https://api.cloudflare.com/client/v4/accounts/{account_id}/ai/v1',
    host: 'api.cloudflare.com',
    defaultModel: '@cf/openai/gpt-oss-120b',
    backupModels: ['@cf/openai/gpt-oss-20b', '@cf/meta/llama-3.3-70b-instruct-fp8-fast'],
    allowedModels: ['@cf/openai/gpt-oss-120b', '@cf/openai/gpt-oss-20b', '@cf/meta/llama-3.3-70b-instruct-fp8-fast'],
    modelKey: 'cloudflare',
    jsonMode: false,
    maxOutputTokens: 8192,
    // llama-3.3-70b has a 24,000-token context (its model page): a smaller output limit leaves room for the prompt.
    maxOutputTokensByModel: { '@cf/meta/llama-3.3-70b-instruct-fp8-fast': 4096 },
    // Neurons per million tokens, input and output apart, from developers.cloudflare.com/workers-ai/platform/pricing/ (LLM model pricing, page
    // updated 20 Oct 2026): src/ai/leg-budget.js counts them against the app's own 8,000-Neurons day (the free allowance is 10,000).
    neuronsPerMillionTokens: {
      '@cf/openai/gpt-oss-120b': { input: 31818, output: 68182 },
      '@cf/openai/gpt-oss-20b': { input: 18182, output: 27273 },
      '@cf/meta/llama-3.3-70b-instruct-fp8-fast': { input: 26668, output: 204805 },
    },
    noRedirect: true,
    timeoutMs: 150_000,
    freeModelsOnly: true,
    privacy: 'public_only',
    relay: false,
    appUse: true,
    optIn: true,
  },
  {
    id: 'agentrouter',
    name: 'AgentRouter',
    label: 'AgentRouter (third-party relay, public work only)',
    labelHi: 'AgentRouter: third-party relay, data goes through their server. Public tasks only.',
    secretName: 'agentrouter_api_key',
    baseUrl: 'https://agentrouter.org/v1',
    host: 'agentrouter.org',
    defaultModel: 'gpt-6.1-sol',
    backupModels: ['gpt-5.6-sol', 'gpt-6-astra'],
    modelKey: 'agentrouter',
    jsonMode: false,
    timeoutMs: 150_000,
    freeModelsOnly: false,
    privacy: 'public_only',
    relay: true,
    appUse: false,
    offReason: 'AgentRouter: for coding tools only (Claude Code / Codex) — their Terms of Use forbid content work, so it is disabled in this app',
  },
  {
    // GitHub closed GitHub Models: never called. The entry stays so that a saved order, an old token and the history still have a name for it.
    id: 'github_models',
    name: 'GitHub Models',
    label: 'GitHub Models (closed)',
    labelHi: 'GitHub Models (retired)',
    secretName: 'github_models_token',
    baseUrl: 'https://models.github.ai/inference',
    host: 'models.github.ai',
    defaultModel: 'openai/gpt-4.1-mini',
    backupModels: [],
    modelKey: 'github',
    jsonMode: true,
    timeoutMs: 180_000,
    freeModelsOnly: false,
    privacy: 'any',
    relay: false,
    appUse: false,
    closed: true,
    offReason: 'GitHub closed GitHub Models',
  },
].map(freezeEntry));

export const PROVIDER_IDS = Object.freeze(PROVIDERS.map((p) => p.id));

/** The free legs tried after the main AI, in order, when Settings → AI has no order of its own. */
export const DEFAULT_FALLBACK_CHAIN = Object.freeze(['gemini', 'openrouter']);

/** Whether the app may call this provider at all (AgentRouter: no, see above). */
export const isAppLeg = (id) => PROVIDERS.some((p) => p.id === id && p.appUse !== false);

const isClosed = (id) => PROVIDERS.some((p) => p.id === id && p.closed);

/** The addresses of GitHub Models, old and new. It is closed: never asked, as a free AI or as the main AI. */
export const CLOSED_AI_HOSTS = Object.freeze(['models.github.ai', 'models.inference.ai.azure.com']);

export function isClosedAiUrl(url) {
  try {
    return CLOSED_AI_HOSTS.includes(new URL(url).hostname.toLowerCase().replace(/\.$/, ''));
  } catch {
    return false;
  }
}

/** True when a saved free order names a closed AI and no AI the app can still call: no other AI may take its place. */
export function orderIsClosed(ids) {
  return Array.isArray(ids) && ids.some(isClosed) && !ids.some(isAppLeg);
}

/**
 * The per-task choices in Settings → AI (and the AIs a compare may use), by name: Gemini first (the default).
 * Private work (his request, viewers' comments) has the same list: both legs may get any task.
 */
export const TASK_PICKS = Object.freeze({
  public: Object.freeze(['gemini', 'openrouter', 'groq', 'cloudflare']), // groq-cf leg: public tasks only
  private: Object.freeze(['gemini', 'openrouter']),
});

// Stored before 26 Oct: 'auto' (the main AI, then the free order) and 'agentrouter' (now off) both read as Gemini.
const READS_AS_GEMINI = Object.freeze(['auto', 'agentrouter']);

/** A stored per-task pick as the app reads it today (an unknown value is left for the settings check to refuse). */
export function readTaskPick(value) {
  return READS_AS_GEMINI.includes(value) ? 'gemini' : value;
}

/**
 * A stored fallback order without the legs the app no longer calls. Three things stay apart: an order with a closed AI and nothing
 * the app can call stays that (no other AI is put in); a mixed order keeps the rest in its order; one left empty otherwise
 * (AgentRouter alone) is the default order.
 */
export function readFallbackChain(ids) {
  if (!Array.isArray(ids)) return ids;
  if (orderIsClosed(ids)) return [ids.find(isClosed)];
  const kept = ids.filter((id) => typeof id !== 'string' || !PROVIDERS.some((p) => p.id === id && p.appUse === false));
  return kept.length || !ids.length ? kept : [...DEFAULT_FALLBACK_CHAIN];
}

export function providerById(id) {
  return PROVIDERS.find((p) => p.id === id) ?? null;
}

// "vendor/model:free" — a free variant on OpenRouter is the model id with ":free" at the very end.
const FREE_ID = /^[a-z0-9][\w.-]*\/[\w.:-]*[\w.-]:free$/i;

export function isFreeModelId(id) {
  return typeof id === 'string' && FREE_ID.test(id);
}

/**
 * Whether this provider may be sent this model id. A provider that is not free-only takes any id; OpenRouter takes ids
 * ending in ":free"; Groq and Cloudflare (groq-cf leg) take only the ids on their own allow-list.
 */
export function isFreeModelFor(provider, modelId) {
  if (!provider?.freeModelsOnly) return true;
  if (provider.allowedModels) return typeof modelId === 'string' && provider.allowedModels.includes(modelId);
  return isFreeModelId(modelId);
}

/** Whether every Secrets slot this leg needs is stored (its key, and for Cloudflare the account ID too). */
export function legHasSecrets(provider, secrets) { // groq-cf leg
  return Boolean(secrets?.has?.(provider.secretName)) && (!provider.accountIdSecret || Boolean(secrets.has(provider.accountIdSecret)));
}

/** Refuses a model id that could cost money on a free-only provider, before any key is read. */
export function assertFreeModel(provider, modelId) {
  if (isFreeModelFor(provider, modelId)) return;
  if (provider.allowedModels) { // groq-cf leg
    throw new AppError('paid_model_refused',
      `${provider.label}: model "${String(modelId ?? '').slice(0, 80)}" is not on the free list, so it was not called (allowed: ${provider.allowedModels.join(', ')})`,
      { status: 412, hint: `Setup → AI → ${provider.name} model: pick one of the listed ids, e.g. ${provider.defaultModel}.` });
  }
  throw new AppError('paid_model_refused',
    `${provider.label}: model "${String(modelId ?? '').slice(0, 80)}" is not a free model, so it was not called (only ids ending in ":free" are allowed: $0)`,
    { status: 412, hint: 'Setup → AI → OpenRouter model: pick an id that ends in ":free", e.g. google/gemma-4-31b-it:free.' });
}
