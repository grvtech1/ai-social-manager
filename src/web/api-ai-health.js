// GET /api/ai/health — one status entry per AI provider that has been called this session.
// No secrets, no prompts. The tracker (src/ai/provider-health.js) holds only the last known
// outcome so the dashboard can show a green/amber/red row without hitting any external service.
//
// Response: { ok: true, data: { providers: [{ name, status, until, code, updatedAt }] } }
import { getAllProviderHealth } from '../ai/provider-health.js';
import { ok } from './http.js';

export function registerAiHealth(router, _ctx) {
  router.get('/api/ai/health', (_req, res) => {
    ok(res, { providers: getAllProviderHealth() });
  });
}
