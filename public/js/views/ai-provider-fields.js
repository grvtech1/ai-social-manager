// Settings → AI: the free legs (order, model) and the per-task AI, each with where it shows up in the app. Pure data
// ([path, label, type, help, options], the shape setup.js renders), so tests can check it without a browser. The values
// match src/core/settings.js (ai.fallbackChain, ai.fallbackModels, ai.taskProviders) and TASK_PICKS in
// src/ai/provider-registry.js: the AIs by name, Gemini first, no hidden "auto".

// AgentRouter stays off for the app (its Terms of Use, clause I.7, forbid content work; src/ai/provider-registry.js).
export const AGENTROUTER_OFF = 'AgentRouter: for coding tools only (Claude Code / Codex) — their Terms of Use forbid content work, so it is disabled in this app';

/**
 * The free AIs the app can use, for the "Free AI keys" card (ai-leg-status.js): the Secrets slots each one needs,
 * the setting that holds its model, and whether it only gets public work. Same ids and slots as the registry.
 * Groq and Cloudflare (groq-cf leg) are off until they are added to the order below.
 */
export const AI_LEGS = Object.freeze([
  { id: 'gemini', name: 'Gemini', secrets: ['gemini_api_key'], modelPath: 'ai.fallbackModels.gemini', publicOnly: false, note: 'Any work. The default.' },
  { id: 'openrouter', name: 'OpenRouter', secrets: ['openrouter_api_key'], modelPath: 'ai.fallbackModels.openrouter', publicOnly: false, note: 'Any work. Free models only ($0).' },
  { id: 'groq', name: 'Groq', secrets: ['groq_api_key'], modelPath: 'ai.fallbackModels.groq', publicOnly: true, note: 'Key from a Groq account on the Free plan, no card. 3 listed models only.' },
  { id: 'cloudflare', name: 'Cloudflare', secrets: ['cloudflare_api_token', 'cloudflare_account_id'], modelPath: 'ai.fallbackModels.cloudflare', publicOnly: true, note: 'Free plan: 10,000 Neurons a day; the app stops at 8,000. A paid account can still be billed, so use a Free-plan account without a card. Needs the API token and the account ID.' },
].map((leg) => Object.freeze({ ...leg, secrets: Object.freeze(leg.secrets) })));

const BASE_CHOICES = Object.freeze([
  { value: 'gemini', label: 'Gemini (free key) — default' },
  { value: 'openrouter', label: 'OpenRouter (free models only, $0)' },
]);
// Public tasks (news, ideas, hooks, scripts from public facts) may also use the two public-only AIs.
const PUBLIC_CHOICES = Object.freeze([
  ...BASE_CHOICES,
  { value: 'groq', label: 'Groq (Free plan, public work only)' },
  { value: 'cloudflare', label: 'Cloudflare (free Neurons, public work only)' },
]);
const PRIVATE_TASKS = new Set(['scene', 'comments']);

/** Where each task's AI answer shows up in the app (checked against the call sites on 25 Oct). */
export const TASK_WHERE = Object.freeze({
  ideas: 'Where: Ideas → Idea inbox new idea drafts (auto on Monday when the pool is low, or via "Draft ideas now").',
  extract: 'Where: summary and facts from each source page before script writing (shown in Ideas → Evidence).',
  script: 'Where: Studio video script — scenes, 3 hooks, title, description, caption (new script, Regenerate → New script, Hinglish version).',
  imagepost: 'Where: Posts tab image post (carousel) slides and caption.',
  scene: 'Where: Studio → Script tab "Rewrite with AI…" for a scene (rewrites one scene on your instruction).',
  comments: 'Where: Community "Draft reply" for a comment.',
});

const PICK_HELP = 'This AI runs first; if it is busy (503, timeout, limit) the next AI in the free order runs and the job records who produced it.';
const PRIVATE_HELP = 'Private work (your request / viewers\' comments).';

const task = (key, label, extra) => [`ai.taskProviders.${key}`, label, 'select', `${TASK_WHERE[key]} ${PICK_HELP}${extra ? ` ${extra}` : ''}`, PRIVATE_TASKS.has(key) ? BASE_CHOICES : PUBLIC_CHOICES];

export const AI_PROVIDER_FIELDS = Object.freeze([
  ['ai.freeFallbacks', 'Free AI: Gemini / OpenRouter / Groq / Cloudflare (free)', 'checkbox', 'Off = main AI only (tasks below also use main AI, and AI compare is disabled).'],
  ['ai.fallbackChain', 'Free AI order (one per line: gemini, openrouter, groq, cloudflare)', 'lines',
    'Top entry runs first. If a task is busy, the next AI in this order runs. Groq and Cloudflare get public work only; they run when you add them here, pick them for a public task below, or (with a saved key) take part in AI compare. GitHub Models is closed and is never called. Adding agentrouter will remove it (disabled in this app).'],
  ['ai.fallbackModels.openrouter', 'OpenRouter model (":free" ids only)', 'text', 'e.g. nvidia/nemotron-3-ultra-550b-a55b:free or google/gemma-4-31b-it:free. A paid model id will not be saved.'],
  ['ai.fallbackModels.groq', 'Groq model (free list only)', 'text', 'Key from a Groq account on the Free plan, no card. Public work only. Allowed: openai/gpt-oss-120b, openai/gpt-oss-20b, qwen/qwen3.8-27b. Any other id will not be saved.'],
  ['ai.fallbackModels.cloudflare', 'Cloudflare model (free list only)', 'text', 'Public work only. Allowed: @cf/openai/gpt-oss-120b, @cf/openai/gpt-oss-20b, @cf/meta/llama-3.3-70b-instruct-fp8-fast. Any other id will not be saved.'],
  task('ideas', 'Idea drafts: which AI'),
  task('extract', 'Source summary: which AI'),
  task('script', 'Video script: which AI'),
  task('imagepost', 'Image posts: which AI'),
  task('scene', 'Scene rewrite: which AI', PRIVATE_HELP),
  task('comments', 'Comment replies: which AI', PRIVATE_HELP),
].map((f) => Object.freeze(f)));
