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
import { AppError } from '../core/errors.js';

const freezeEntry = (p) => Object.freeze({ ...p, backupModels: Object.freeze([...(p.backupModels ?? [])]) });

/**
 * privacy: 'any' = may get any AI task the app sends; 'public_only' = only calls whose privacy class is 'public'
 * (src/ai/egress-guard.js). relay: a third party that passes every prompt on to someone else's model.
 * jsonMode: send response_format {type: json_object}; false = the JSON comes from the prompt and the repair step.
 * name: the short name in his notes ("OpenRouter busy tha"). appUse: false = never called by the app (offReason says
 * why, in Hinglish, for Setup → AI).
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
    defaultModel: 'gemini-3.8-flash',
    // Older models answer when the newest are overloaded (12 Oct: 3.8, 3.7 and flash-latest all 503, 3.5 fine).
    backupModels: ['gemini-3.7-flash', 'gemini-flash-latest', 'gemini-3.5-flash'],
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
    labelHi: 'OpenRouter: sirf ":free" models, $0',
    secretName: 'openrouter_api_key',
    baseUrl: 'https://openrouter.ai/api/v1',
    host: 'openrouter.ai',
    defaultModel: 'nvidia/nemotron-3-ultra-550b-a55b:free',
    backupModels: ['google/gemma-4-31b-it:free', 'nvidia/nemotron-3.5-lightning:free'],
    modelKey: 'openrouter',
    jsonMode: false,
    timeoutMs: 150_000,
    freeModelsOnly: true,
    privacy: 'any',
    relay: false,
    appUse: true,
  },
  {
    id: 'agentrouter',
    name: 'AgentRouter',
    label: 'AgentRouter (third-party relay, public work only)',
    labelHi: 'AgentRouter: third-party relay, data unke server se hoke jaata hai. Sirf public kaam.',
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
    offReason: 'AgentRouter: sirf coding tools (Claude Code/Codex) ke liye — unki terms content banane ke liye mana karti hain, isliye app mein band',
  },
  {
    // Retired leg (no new keys since 30 Jul): only used when he puts it in the fallback order himself.
    id: 'github_models',
    name: 'GitHub Models',
    label: 'GitHub Models (old)',
    labelHi: 'GitHub Models (purana)',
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
    appUse: true,
  },
].map(freezeEntry));

export const PROVIDER_IDS = Object.freeze(PROVIDERS.map((p) => p.id));

/** The free legs tried after the main AI, in order, when Settings → AI has no order of its own. */
export const DEFAULT_FALLBACK_CHAIN = Object.freeze(['gemini', 'openrouter']);

/** Whether the app may call this provider at all (AgentRouter: no, see above). */
export const isAppLeg = (id) => PROVIDERS.some((p) => p.id === id && p.appUse !== false);

/**
 * The per-task choices in Settings → AI (and the AIs a compare may use), by name: Gemini first (the default).
 * Private work (his request, viewers' comments) has the same list: both legs may get any task.
 */
export const TASK_PICKS = Object.freeze({
  public: Object.freeze(['gemini', 'openrouter']),
  private: Object.freeze(['gemini', 'openrouter']),
});

// Stored before 26 Oct: 'auto' (the main AI, then the free order) and 'agentrouter' (now off) both read as Gemini.
const READS_AS_GEMINI = Object.freeze(['auto', 'agentrouter']);

/** A stored per-task pick as the app reads it today (an unknown value is left for the settings check to refuse). */
export function readTaskPick(value) {
  return READS_AS_GEMINI.includes(value) ? 'gemini' : value;
}

/** A stored fallback order without the legs the app no longer calls; left empty by that = the default order. */
export function readFallbackChain(ids) {
  if (!Array.isArray(ids)) return ids;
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

/** Refuses a model id that could cost money on a free-only provider, before any key is read. */
export function assertFreeModel(provider, modelId) {
  if (!provider?.freeModelsOnly || isFreeModelId(modelId)) return;
  throw new AppError('paid_model_refused',
    `${provider.label}: model "${String(modelId ?? '').slice(0, 80)}" is not a free model, so it was not called (only ids ending in ":free" are allowed: $0)`,
    { status: 412, hint: 'Setup → AI → OpenRouter model: pick an id that ends in ":free", e.g. google/gemma-4-31b-it:free.' });
}
