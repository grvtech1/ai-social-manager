// The real model function of the script A/B harness: free legs only, one request per call, stepping down to the next
// free model when one is busy (429/503), limited or retired (404). Used only by `script-ab.mjs` without --dry-run.
// It does not use the app's database, cost ledger or main AI: only each leg's own key, sent only to that leg's own host.
import { openaiCompatibleStructured } from '../../src/ai/openai-compatible.js';
import { providerById } from '../../src/ai/provider-registry.js';
import { assertProviderHost } from '../../src/ai/egress-guard.js';
import { assertFreeOnlyPlan } from './script-ab-guard.mjs';

const steppable = (err) => err?.status === 404 || err?.status === 429 || err?.status === 503 || err?.retryable === true || err?.code === 'ai_rate_limited' || err?.code === 'ai_quota';

/**
 * @param {{ plan: Array<{provider: string, model: string}>, secrets: { get(name: string): Promise<string|null> }, geminiFreeKey?: boolean, structured?: Function }} opts
 * `plan` is checked by the free-only guard NOW (it throws code free_only_refused), so a paid model never reaches a request.
 * `structured` is the transport (default: the app's OpenAI-compatible client); tests pass a fake.
 * @returns {(request: { system: string, user: string, schema: object }) => Promise<{ data: any, provider: string, model: string }>}
 */
export function createLiveCall({ plan, secrets, geminiFreeKey = false, structured = openaiCompatibleStructured }) {
  const frozenPlan = Object.freeze(assertFreeOnlyPlan(plan, { geminiFreeKey }).map((p) => Object.freeze({ ...p })));
  const spent = new Set(); // legs whose daily quota said "spent": left out for the rest of the run
  return async function callLive({ system, user, schema }) {
    let lastErr = null;
    const noKey = new Set();
    for (const { provider: id, model } of frozenPlan) {
      if (spent.has(id) || noKey.has(id)) continue;
      const leg = providerById(id);
      const apiKey = await secrets.get(leg.secretName);
      if (!apiKey) { noKey.add(id); continue; }
      assertProviderHost(leg, `${leg.baseUrl.replace(/\/$/, '')}/chat/completions`);
      try {
        const result = await structured({ baseUrl: leg.baseUrl, apiKey, model, system, user, schema, timeoutMs: leg.timeoutMs, jsonMode: leg.jsonMode, maxTokens: leg.maxOutputTokens ?? null, legQuota: true, redirect: leg.noRedirect ? 'error' : null });
        return { data: result.data, provider: id, model: result.model ?? model };
      } catch (err) {
        if (!steppable(err)) throw err;
        if (err.code === 'ai_quota') spent.add(id);
        lastErr = err;
      }
    }
    if (lastErr) throw lastErr;
    throw new Error('No key is stored for any chosen free leg (secret not stored); nothing was sent');
  };
}
