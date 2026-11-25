// The AI for the AI Edit tasks (the storyboard, the take review, chat changes, suggestions). Free means ₹0: only Gemini
// answers (not the other free fallbacks) — the free model saved in Setup → AI first, then the registry backup — and when
// his Gemini key has billing on (Setup → AI: not a free-tier key) the AI is not called at all — the rules make the plan —
// unless he picks the main AI (aiEdit.ai = 'main'), which may cost money. Gemini 4 Argon (his 15 Oct choice) is no
// longer picked on its own (25 Nov, his choice): his free key's limit for it is 0, so it only wasted the first request.
// It is asked when he saves it in Setup → AI himself.

/** Settings under which no AI is called (structuredCall refuses; the callers fall back to the rules). */
const noAi = (settings) => ({ ...settings, ai: { ...settings.ai, provider: 'template', freeFallbacks: false } });

/**
 * The settings an AI Edit task calls the AI with, and which model that is:
 * { settings, model, source, none? }. 'free' (the default): Gemini only, never a billed key (none: true — no AI is
 * called, the rules decide); 'main': the main AI of Setup → AI.
 */
export async function editAiSettings({ settings, secrets }) {
  if (settings.aiEdit?.ai === 'local') {
    return { settings: { ...settings, ai: { ...settings.ai, provider: 'local', freeFallbacks: false } }, model: settings.ai.local?.model ?? null, source: 'local AI on this PC (no cloud fallback)' };
  }
  if (settings.aiEdit?.ai === 'main') return { settings, model: null, source: 'main AI' };
  if (!secrets?.has?.('gemini_api_key')) return { settings: noAi(settings), model: null, none: true, source: 'rules only (no Gemini key in Setup → Secrets)' };
  if (settings.ai.gemini?.freeTier === false) return { settings: noAi(settings), model: null, none: true, source: 'rules only (your Gemini key has billing on: choose "Main AI" to use it)' };
  const free = { ...settings, ai: { ...settings.ai, provider: 'template', freeFallbacks: true, fallbackOnly: ['gemini'] } };
  return { settings: free, model: settings.ai.fallbackModels?.gemini ?? null, source: 'free Gemini' };
}
