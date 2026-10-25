// Settings → AI: the free legs (order, model) and the per-task AI, each with where it shows up in the app. Pure data
// ([path, label, type, help, options], the shape setup.js renders), so tests can check it without a browser. The values
// match src/core/settings.js (ai.fallbackChain, ai.fallbackModels, ai.taskProviders) and TASK_PICKS in
// src/ai/provider-registry.js: the AIs by name, Gemini first, no hidden "auto".

// AgentRouter stays off for the app (its Terms of Use, clause I.7, forbid content work; src/ai/provider-registry.js).
export const AGENTROUTER_OFF = 'AgentRouter: sirf coding tools (Claude Code/Codex) ke liye — unki terms content banane ke liye mana karti hain, isliye app mein band';

const CHOICES = Object.freeze([
  { value: 'gemini', label: 'Gemini (free key) — default' },
  { value: 'openrouter', label: 'OpenRouter (sirf free models, $0)' },
]);

/** Where each task's AI answer shows up in the app (checked against the call sites on 25 Oct). */
export const TASK_WHERE = Object.freeze({
  ideas: 'Kahan: Ideas → Idea inbox ke naye idea drafts (har Monday pool kam ho to apne aap, ya "Draft ideas now" se).',
  extract: 'Kahan: script likhne se pehle har source page ka summary aur facts (Ideas → Evidence mein dikhte hain).',
  script: 'Kahan: Studio mein video ka script: scenes, 3 hooks, title, description, caption (naya script, Regenerate → New script, Hinglish version).',
  imagepost: 'Kahan: Posts tab mein image post (carousel) ke slides aur caption.',
  scene: 'Kahan: Studio → Script tab mein kisi scene ka "Rewrite with AI…" (aapke kehne par ek scene dobara).',
  comments: 'Kahan: Community mein comment ka "Draft reply".',
});

const PICK_HELP = 'Yahi AI pehle; woh busy ho (503, timeout, limit) to free order ka agla AI likhta hai aur job mein likha aata hai kisne banaya.';
const PRIVATE_HELP = 'Private kaam (aapka request / viewers ke comments).';

const task = (key, label, extra) => [`ai.taskProviders.${key}`, label, 'select', `${TASK_WHERE[key]} ${PICK_HELP}${extra ? ` ${extra}` : ''}`, CHOICES];

export const AI_PROVIDER_FIELDS = Object.freeze([
  ['ai.freeFallbacks', 'Free AI: Gemini / OpenRouter (free)', 'checkbox', 'Off = sirf main AI (neeche ke kaam bhi main AI se, aur AI muqabla band).'],
  ['ai.fallbackChain', 'Free AI ka order (ek line mein ek: gemini, openrouter)', 'lines',
    'Upar wala pehle. Koi kaam busy ho to isi order mein agla AI. github_models purana hai. agentrouter likhoge to hat jaayega (app mein band).'],
  ['ai.fallbackModels.openrouter', 'OpenRouter model (sirf ":free" wale ids)', 'text', 'Jaise nvidia/nemotron-3-ultra-550b-a55b:free ya google/gemma-4-31b-it:free. Paid id save nahi hoga.'],
  task('ideas', 'Idea drafts: kaunsa AI'),
  task('extract', 'Source summary: kaunsa AI'),
  task('script', 'Video script: kaunsa AI'),
  task('imagepost', 'Image posts: kaunsa AI'),
  task('scene', 'Scene rewrite: kaunsa AI', PRIVATE_HELP),
  task('comments', 'Comment replies: kaunsa AI', PRIVATE_HELP),
].map((f) => Object.freeze(f)));
