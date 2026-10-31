// Settings → AI: the free legs (order, model) and the per-task AI, each with where it shows up in the app. Pure data
// ([path, label, type, help, options], the shape setup.js renders), so tests can check it without a browser. The values
// match src/core/settings.js (ai.fallbackChain, ai.fallbackModels, ai.taskProviders) and TASK_PICKS in
// src/ai/provider-registry.js: the AIs by name, Gemini first, no hidden "auto".

// AgentRouter stays off for the app (its Terms of Use, clause I.7, forbid content work; src/ai/provider-registry.js).
export const AGENTROUTER_OFF = 'AgentRouter: for coding tools only (Claude Code / Codex) — their Terms of Use forbid content work, so it is disabled in this app';

const CHOICES = Object.freeze([
  { value: 'gemini', label: 'Gemini (free key) — default' },
  { value: 'openrouter', label: 'OpenRouter (free models only, $0)' },
]);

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

const task = (key, label, extra) => [`ai.taskProviders.${key}`, label, 'select', `${TASK_WHERE[key]} ${PICK_HELP}${extra ? ` ${extra}` : ''}`, CHOICES];

export const AI_PROVIDER_FIELDS = Object.freeze([
  ['ai.freeFallbacks', 'Free AI: Gemini / OpenRouter (free)', 'checkbox', 'Off = main AI only (tasks below also use main AI, and AI compare is disabled).'],
  ['ai.fallbackChain', 'Free AI order (one per line: gemini, openrouter)', 'lines',
    'Top entry runs first. If a task is busy, the next AI in this order runs. github_models is retired. Adding agentrouter will remove it (disabled in this app).'],
  ['ai.fallbackModels.openrouter', 'OpenRouter model (":free" ids only)', 'text', 'e.g. nvidia/nemotron-3-ultra-550b-a55b:free or google/gemma-4-31b-it:free. A paid model id will not be saved.'],
  task('ideas', 'Idea drafts: which AI'),
  task('extract', 'Source summary: which AI'),
  task('script', 'Video script: which AI'),
  task('imagepost', 'Image posts: which AI'),
  task('scene', 'Scene rewrite: which AI', PRIVATE_HELP),
  task('comments', 'Comment replies: which AI', PRIVATE_HELP),
].map((f) => Object.freeze(f)));
