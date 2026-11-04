// GET /api/ai/health — one status entry per AI provider that has been called this session.
// No secrets, no prompts. The tracker (src/ai/provider-health.js) holds only the last known
// outcome so the dashboard can show a green/amber/red row without hitting any external service.
// legs (groq-cf leg): the daily budget of each limited free leg (Groq, Cloudflare) kept by the app itself
// (src/ai/leg-budget.js): calls and tokens today, the caps, and whether the app has stopped the leg until the reset.
//
// Response: { ok: true, data: { providers: [{ name, status, until, code, updatedAt }], legs: [{ id, calls, callCap, tokens, tokenCap, spentUntil, limitReached, resetAt }] } }
import { getAllProviderHealth } from '../ai/provider-health.js';
import { legBudgetSummary } from '../ai/leg-budget.js';
import { ok } from './http.js';

export function registerAiHealth(router, ctx) {
  router.get('/api/ai/health', (_req, res) => {
    ok(res, { providers: getAllProviderHealth(), legs: ctx?.db ? legBudgetSummary(ctx.db) : [] });
  });
}
