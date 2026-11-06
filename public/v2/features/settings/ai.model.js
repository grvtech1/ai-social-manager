// R4-V2 P7-S1: AI, pure. The five main-AI choices, the free AIs and what their keys say, the warnings about missing keys, and the field
// specs of the AI form (spending limits, free order, which AI does which task, advanced). Labels and help sit in strings/en.js (settingsA.ai.fields),
// found by each spec's `key`. No DOM, no network, no key value: only "is a key saved" (a function the caller passes).
import { STRINGS } from '../../strings/en.js';
import { PROVIDER_KEYS } from './secrets.model.js';

const T = STRINGS.settingsA;

const WORDS = Object.freeze({ gpt: 'GPT', claude: 'Claude', gemini: 'Gemini', gemma: 'Gemma', pro: 'Pro', mini: 'Mini', nano: 'Nano', flash: 'Flash', lite: 'Lite', preview: 'Preview', latest: 'Latest', opus: 'Opus', sonnet: 'Sonnet', haiku: 'Haiku', codex: 'Codex', chat: 'Chat' });
const word = (w) => WORDS[w] ?? (/^[a-z]/.test(w) ? w[0].toUpperCase() + w.slice(1) : w);

/** gpt-5.5 -> "GPT-5.5", claude-sonnet-5-5 -> "Claude Sonnet 5.5", gemini-3.8-flash -> "Gemini 3.8 Flash". */
export function prettyModel(id) {
  const text = String(id ?? '');
  const gpt = text.match(/^gpt-([\d.]+)(.*)$/);
  if (gpt) return `GPT-${gpt[1]}${gpt[2].replace(/-(\w+)/g, (m, w) => ` ${word(w)}`)}`;
  const claude = text.match(/^claude-([a-z]+)-(\d+)-(\d+)$/);
  if (claude) return `Claude ${word(claude[1])} ${claude[2]}.${claude[3]}`;
  return text.split('-').map(word).join(' ');
}

/** The free AIs: the key slots each one needs, the setting that holds its model, and whether it only gets public work. */
export const FREE_LEGS = Object.freeze([
  { id: 'gemini', secrets: ['gemini_api_key'], modelPath: 'ai.fallbackModels.gemini', publicOnly: false },
  { id: 'openrouter', secrets: ['openrouter_api_key'], modelPath: 'ai.fallbackModels.openrouter', publicOnly: false },
  { id: 'groq', secrets: ['groq_api_key'], modelPath: 'ai.fallbackModels.groq', publicOnly: true },
  { id: 'cloudflare', secrets: ['cloudflare_api_token', 'cloudflare_account_id'], modelPath: 'ai.fallbackModels.cloudflare', publicOnly: true },
].map((leg) => Object.freeze({ ...leg, name: T.ai.legs[leg.id].name, note: T.ai.legs[leg.id].note, secrets: Object.freeze(leg.secrets) })));

/** The price line of a model: free key, unknown (no paid calls until a price is added), your own rates, or the list price. */
export function priceText(p) {
  const P = T.ai.price;
  if (p?.freeTier) return P.free;
  if (!p) return P.unknown;
  const rates = { input: p.inputPerMTok, output: p.outputPerMTok };
  if (p.yours) return p.inputPerMTok || p.outputPerMTok ? P.yours.replace('{input}', rates.input).replace('{output}', rates.output) : P.noRates;
  return P.list.replace('{input}', rates.input).replace('{output}', rates.output);
}

/** A free AI's key status: saved, none, or half (Cloudflare has the token but not the account ID). tone: ok | warn. */
export function legStatus(leg, has) {
  const saved = leg.secrets.map((name) => has(name));
  if (saved.every(Boolean)) return { code: 'saved', text: T.ai.keyStatus.saved, tone: 'ok' };
  if (saved[0] && leg.secrets.length > 1) return { code: 'half', text: T.ai.keyStatus.half, tone: 'warn' };
  return { code: 'none', text: T.ai.keyStatus.none, tone: 'warn' };
}

const ANY_WORK_KEYS = Object.freeze(['gemini_api_key', 'openrouter_api_key', 'github_models_token']);

/**
 * What to warn about when the free AIs are on: 'none' (no usable key), 'public_only' (only Groq or Cloudflare, which never get private work:
 * comments, his own requests, AI Edit), or null. A Cloudflare token without its account ID is not a key.
 */
export function freeKeyWarning({ freeFallbacks, has }) {
  if (!freeFallbacks || ANY_WORK_KEYS.some((name) => has(name))) return null;
  return has('groq_api_key') || (has('cloudflare_api_token') && has('cloudflare_account_id')) ? 'public_only' : 'none';
}

const CHOICES = Object.freeze([
  { id: 'openai', provider: 'openai_compatible', section: 'openaiCompatible' },
  { id: 'gemini', provider: 'gemini', section: 'gemini' },
  { id: 'anthropic', provider: 'anthropic', section: 'anthropic' },
  { id: 'local', provider: 'local', section: 'local' },
  { id: 'template', provider: 'template', section: null },
].map((c) => Object.freeze({ ...c, label: T.ai.choices[c.id], keyName: PROVIDER_KEYS[c.id] ?? null })));

/** The five main-AI choices with their key status (true / false, or null when no key is needed) and whether each is the current one. */
export function aiChoices(ai, has) {
  return CHOICES.map((c) => Object.freeze({ ...c, keySet: c.keyName ? Boolean(has(c.keyName)) : null, current: c.provider === ai?.provider }));
}

/** The choice that is saved now; "no AI" for a provider the list does not know. */
export const currentAiChoice = (ai) => CHOICES.find((c) => c.provider === ai?.provider) ?? CHOICES.find((c) => c.id === 'template');

/** PUT /api/settings body for the chooser: the provider and its model only, so the rest of ai.* is not overwritten. */
export function aiSavePatch(choiceId, model) {
  const choice = CHOICES.find((c) => c.id === choiceId);
  if (!choice) throw new TypeError(`aiSavePatch: unknown choice "${String(choiceId)}"`);
  return { ai: { provider: choice.provider, ...(choice.section && model ? { [choice.section]: { model } } : {}) } };
}

// ---------- the form: field specs (labels and help are settingsA.ai.fields[key]) ----------
const opts = (...values) => values.map((value) => ({ value, label: value }));
const PRIVATE_TASKS = opts('gemini', 'openrouter');
const PUBLIC_TASKS = opts('gemini', 'openrouter', 'groq', 'cloudflare');
const spec = (key, path, type, extra = {}) => Object.freeze({ key, path, type, ...extra });

export const AI_FIELDS = Object.freeze({
  spending: Object.freeze([
    spec('dailyUsd', 'budget.dailyUsd', 'number', { min: 0, max: 1000 }),
    spec('monthlyUsd', 'budget.monthlyUsd', 'number', { min: 0, max: 10000 }),
    spec('perJobMaxUsd', 'budget.perJobMaxUsd', 'number', { min: 0, max: 100 }),
  ]),
  free: Object.freeze([
    spec('freeFallbacks', 'ai.freeFallbacks', 'switch'),
    spec('fallbackChain', 'ai.fallbackChain', 'lines'),
  ]),
  tasks: Object.freeze([
    spec('taskIdeas', 'ai.taskProviders.ideas', 'select', { options: PUBLIC_TASKS }),
    spec('taskExtract', 'ai.taskProviders.extract', 'select', { options: PUBLIC_TASKS }),
    spec('taskScript', 'ai.taskProviders.script', 'select', { options: PUBLIC_TASKS }),
    spec('taskImagepost', 'ai.taskProviders.imagepost', 'select', { options: PUBLIC_TASKS }),
    spec('taskScene', 'ai.taskProviders.scene', 'select', { options: PRIVATE_TASKS }),
    spec('taskComments', 'ai.taskProviders.comments', 'select', { options: PRIVATE_TASKS }),
  ]),
  advanced: Object.freeze([
    spec('effort', 'ai.anthropic.effort', 'select', { options: opts('low', 'medium', 'high', 'xhigh', 'max') }),
    spec('extractionEffort', 'ai.anthropic.extractionEffort', 'select', { options: opts('low', 'medium', 'high') }),
    spec('anthropicFallbacks', 'ai.anthropic.fallbacks', 'switch'),
    spec('maxTokens', 'ai.anthropic.maxTokens', 'number', { min: 1024, max: 64000 }),
    spec('cacheResponses', 'ai.cacheResponses', 'switch'),
    spec('geminiFree', 'ai.gemini.freeTier', 'switch'),
    spec('geminiIn', 'ai.gemini.inputPerMTok', 'number', { min: 0, max: 1000 }),
    spec('geminiOut', 'ai.gemini.outputPerMTok', 'number', { min: 0, max: 1000 }),
    spec('openaiLabel', 'ai.openaiCompatible.label', 'text', { max: 60 }),
    spec('openaiUrl', 'ai.openaiCompatible.baseUrl', 'text', { max: 300 }),
    spec('openaiIn', 'ai.openaiCompatible.inputPerMTok', 'number', { min: 0, max: 1000 }),
    spec('openaiOut', 'ai.openaiCompatible.outputPerMTok', 'number', { min: 0, max: 1000 }),
    spec('localUrl', 'ai.local.baseUrl', 'text', { max: 300 }),
    spec('localContext', 'ai.local.contextTokens', 'number', { min: 2048, max: 8192 }),
    spec('localAnswer', 'ai.local.maxOutputTokens', 'number', { min: 256, max: 3072 }),
    spec('localThreads', 'ai.local.threads', 'number', { min: 1, max: 4 }),
    spec('localTimeout', 'ai.local.timeoutSeconds', 'number', { min: 15, max: 600 }),
    spec('modelGemini', 'ai.fallbackModels.gemini', 'text', { max: 200 }),
    spec('modelOpenrouter', 'ai.fallbackModels.openrouter', 'text', { max: 200 }),
    spec('modelGroq', 'ai.fallbackModels.groq', 'text', { max: 200 }),
    spec('modelCloudflare', 'ai.fallbackModels.cloudflare', 'text', { max: 200 }),
  ]),
});

/** Every spec of the AI form, in the order of the page. */
export const ALL_AI_FIELDS = Object.freeze([...AI_FIELDS.spending, ...AI_FIELDS.free, ...AI_FIELDS.tasks, ...AI_FIELDS.advanced]);
