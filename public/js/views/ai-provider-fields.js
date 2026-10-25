// Settings → AI: the free legs (order, models) and the per-task provider pick. Pure data ([path, label, type, help,
// options], the shape setup.js renders), so tests can check it without a browser. The values match
// src/core/settings.js (ai.fallbackChain, ai.fallbackModels, ai.taskProviders).
const RELAY = 'AgentRouter: third-party relay, data unke server se hoke jaata hai (sirf public kaam)';

const PUBLIC_CHOICES = Object.freeze([
  { value: 'auto', label: 'Auto: main AI, phir free order (Gemini default)' },
  { value: 'gemini', label: 'Gemini (free key)' },
  { value: 'openrouter', label: 'OpenRouter (sirf free models, $0)' },
  { value: 'agentrouter', label: RELAY },
]);
const PRIVATE_CHOICES = Object.freeze(PUBLIC_CHOICES.filter((c) => c.value !== 'agentrouter'));

const PICK_HELP = 'Auto = jaisa abhi. Koi free AI chuno to yeh kaam pehle usi se hoga, phir free order se; main AI is kaam ke liye nahi lagega.';
const PRIVATE_HELP = 'Private kaam (aapka request / viewers ke comments): AgentRouter ko kabhi nahi jaata.';

export const AI_PROVIDER_FIELDS = Object.freeze([
  ['ai.freeFallbacks', 'Free fallbacks: Gemini / OpenRouter (free)', 'checkbox', 'Main AI jawab na de to free AI neeche ke order mein try hote hain. Off = sirf main AI (task picks bhi off).'],
  ['ai.fallbackChain', 'Free AI ka order (ek line mein ek: gemini, openrouter, agentrouter)', 'lines',
    'Upar wala pehle. agentrouter likhoge to woh sirf public kaam mein aayega: third-party relay hai, data unke server se hoke jaata hai. github_models purana hai.'],
  ['ai.fallbackModels.openrouter', 'OpenRouter model (sirf ":free" wale ids)', 'text', 'Jaise nvidia/nemotron-3-ultra-550b-a55b:free ya google/gemma-4-31b-it:free. Paid id save nahi hoga.'],
  ['ai.fallbackModels.agentrouter', 'AgentRouter model', 'text', 'AgentRouter console ki list se, naam bilkul wahi (jaise gpt-6.1-sol). Galat naam = 503.'],
  ['ai.taskProviders.ideas', 'Kaam ke hisaab se AI: idea drafts (news/idea research)', 'select', PICK_HELP, PUBLIC_CHOICES],
  ['ai.taskProviders.extract', 'Kaam ke hisaab se AI: source summary (research)', 'select', PICK_HELP, PUBLIC_CHOICES],
  ['ai.taskProviders.script', 'Kaam ke hisaab se AI: script draft (hooks, title, description, B-roll words)', 'select', PICK_HELP, PUBLIC_CHOICES],
  ['ai.taskProviders.imagepost', 'Kaam ke hisaab se AI: image posts', 'select', PICK_HELP, PUBLIC_CHOICES],
  ['ai.taskProviders.scene', 'Kaam ke hisaab se AI: scene rewrite (aapka request)', 'select', PRIVATE_HELP, PRIVATE_CHOICES],
  ['ai.taskProviders.comments', 'Kaam ke hisaab se AI: comment replies', 'select', PRIVATE_HELP, PRIVATE_CHOICES],
].map((f) => Object.freeze(f)));
