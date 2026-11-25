// The AI for the AI Edit tasks (the storyboard, the take review). His choice (15 Oct): Gemini 4
// Argon, on the free Gemini key. Its API id is used only once his key's live model list shows it —
// never a guessed id (12 Oct: a guessed "gpt-6" answered 404) — and until then the free Gemini model
// set in Setup → AI. Free means ₹0: only Gemini answers (not the other free fallbacks), and when his
// Gemini key has billing on (Setup → AI: not a free-tier key) the AI is not called at all — the
// rules make the plan — unless he picks the main AI (aiEdit.ai = 'main'), which may cost money.
import { listModels as liveModels } from './models.js';

const ARGON = /argon/i;

/** The newest Argon model in a provider's list (ids as models.js returns them), or null. */
export function pickArgon(models) {
  const ids = (models ?? []).map((m) => (typeof m === 'string' ? m : m.id)).filter((id) => ARGON.test(id));
  // models.js lists newest first; a preview is taken only when no stable one is there.
  return ids.find((id) => !/preview|exp/i.test(id)) ?? ids[0] ?? null;
}

/** Settings under which no AI is called (structuredCall refuses; the callers fall back to the rules). */
const noAi = (settings) => ({ ...settings, ai: { ...settings.ai, provider: 'template', freeFallbacks: false } });

/**
 * The settings an AI Edit task calls the AI with, and which model that is:
 * { settings, model, argon, source, none? }. 'free' (the default): Gemini only, Argon when listed, never
 * a billed key (none: true — no AI is called, the rules decide); 'main': the main AI of Setup → AI.
 */
export async function editAiSettings({ settings, secrets, listModels = liveModels }) {
  if (settings.aiEdit?.ai === 'local') {
    return { settings: { ...settings, ai: { ...settings.ai, provider: 'local', freeFallbacks: false } }, model: settings.ai.local?.model ?? null, argon: false, source: 'local AI on this PC (no cloud fallback)' };
  }
  if (settings.aiEdit?.ai === 'main') return { settings, model: null, argon: false, source: 'main AI' };
  if (!secrets?.has?.('gemini_api_key')) return { settings: noAi(settings), model: null, argon: false, none: true, source: 'rules only (no Gemini key in Setup → Secrets)' };
  if (settings.ai.gemini?.freeTier === false) return { settings: noAi(settings), model: null, argon: false, none: true, source: 'rules only (your Gemini key has billing on: choose "Main AI" to use it)' };
  let argon = null;
  try {
    const list = await listModels({ provider: 'gemini', secrets, settings });
    if (list.source === 'live') argon = pickArgon(list.models);
  } catch {
    argon = null; // offline or a refused key: the configured free model answers
  }
  const model = argon ?? settings.ai.fallbackModels?.gemini ?? null;
  // Argon is asked first; when it is limited or busy, the free model saved in Setup → AI is asked next (it is not dropped).
  const saved = settings.ai.fallbackModels?.gemini ?? null;
  const backups = argon && saved && saved !== argon ? { fallbackBackups: { ...settings.ai.fallbackBackups, gemini: [saved] } } : {};
  const free = { ...settings, ai: { ...settings.ai, provider: 'template', freeFallbacks: true, fallbackOnly: ['gemini'], ...backups, fallbackModels: { ...settings.ai.fallbackModels, ...(argon ? { gemini: argon } : {}) } } };
  return { settings: free, model, argon: Boolean(argon), source: argon ? 'Gemini Argon (free key)' : 'free Gemini' };
}
