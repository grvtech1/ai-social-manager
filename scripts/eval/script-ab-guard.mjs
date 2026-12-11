// Free-only guard for the script A/B harness (the owner's zero-spend rule).
//
// The harness may only talk to the app's free legs (src/ai/provider-registry.js). Before any request:
//   - every provider in the plan must be one of FREE_LEGS (never the paid main AI, GitHub Models, AgentRouter, or an unknown name);
//   - every model id must pass the registry's own assertFreeModel (OpenRouter: ids ending in ":free"; Groq / Cloudflare:
//     their allow-list);
//   - every model id must be one the registry itself lists for that leg (default or backup model), so a typo can never reach
//     a paid id on a leg that accepts any id (Gemini);
//   - Gemini accepts any id in the registry check, and a billed key would cost money, so it is used only when the caller
//     states that the stored key is a free-tier key (`geminiFreeKey`).
import { PROVIDERS, TASK_PICKS, assertFreeModel, isAppLeg, providerById } from '../../src/ai/provider-registry.js';

// Cloudflare is left out: its free allowance is counted in Neurons by the app's own budget code, which the harness does not run.
export const FREE_LEGS = Object.freeze(TASK_PICKS.public.filter((id) => isAppLeg(id) && id !== 'cloudflare'));
export const DEFAULT_LEGS = Object.freeze(['openrouter']);

function refuse(message) {
  const err = new Error(`Refused (free models only): ${message}`);
  err.code = 'free_only_refused';
  return err;
}

const vettedModels = (provider) => [provider.defaultModel, ...(provider.backupModels ?? []), ...(provider.allowedModels ?? [])];

/** One { provider, model } entry per model the registry lists for each leg, in order. */
export function planForLegs(legIds) {
  if (!Array.isArray(legIds) || !legIds.length) throw refuse('no AI leg was chosen');
  return legIds.flatMap((id) => {
    if (!FREE_LEGS.includes(id)) throw refuse(`"${id}" is not one of the free legs (${FREE_LEGS.join(', ')})`);
    const provider = providerById(id);
    return [...new Set([provider.defaultModel, ...(provider.backupModels ?? [])])].map((model) => ({ provider: id, model }));
  });
}

/** Throws (code free_only_refused) unless every entry of the plan is a free model of a free leg. Returns the plan. */
export function assertFreeOnlyPlan(plan, { geminiFreeKey = false } = {}) {
  if (!Array.isArray(plan) || !plan.length) throw refuse('the plan has no model to call');
  for (const { provider: id, model } of plan) {
    const provider = PROVIDERS.find((p) => p.id === id);
    if (!provider || !FREE_LEGS.includes(id)) throw refuse(`provider "${String(id).slice(0, 40)}" is not a free leg`);
    if (typeof model !== 'string' || !model) throw refuse(`${id}: no model id given`);
    if (id === 'gemini' && !geminiFreeKey) throw refuse('Gemini is used only when its key is confirmed as a free-tier key (--gemini-free-key)');
    try {
      assertFreeModel(provider, model);
    } catch (err) {
      throw refuse(`${id} model "${model.slice(0, 80)}" is not a free model (${err.message})`);
    }
    if (!vettedModels(provider).includes(model)) throw refuse(`${id} model "${model.slice(0, 80)}" is not one of the registry's listed models`);
  }
  return plan;
}
