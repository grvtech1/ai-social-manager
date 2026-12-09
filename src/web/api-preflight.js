// GET /api/preflight — the read-only preflight panel (src/ops/preflight.js): disk, second drive, tools, sign-ins ending within
// 7 days, Kaggle hours this week, recent AI provider failures. No input, no writes, no network; never a token or account error text.
//
// Response: { ok: true, data: { checks: [{ id, ok, level: 'ok'|'warn'|'block', message, fix }] } }
import { ok } from './http.js';
import { runPreflight } from '../ops/preflight.js';

export function registerPreflight(router, ctx) {
  router.get('/api/preflight', (_req, res) => {
    ok(res, { checks: runPreflight({ db: ctx.db, settings: ctx.getSettings(), log: ctx.log ?? console }) });
  });
}
