// GET /api/preflight — the read-only preflight panel (src/ops/preflight.js): disk, second drive, tools, sign-ins ending within
// 7 days, Kaggle hours this week, recent AI provider failures. No input, no writes, no network; never a token or account error text.
// The checks touch the disk, D:, the tool files and the Kaggle ledger, so the answer is kept for PREFLIGHT_CACHE_MS.
//
// Response: { ok: true, data: { checks: [{ id, ok, level: 'ok'|'warn'|'block', message, fix }] } }
import { ok } from './http.js';
import { runPreflight } from '../ops/preflight.js';

export const PREFLIGHT_CACHE_MS = 60_000;

/** `run` and `now` are for tests. */
export function registerPreflight(router, ctx, { run = runPreflight, now = Date.now } = {}) {
  let cached = null;
  router.get('/api/preflight', (_req, res) => {
    if (!cached || now() - cached.at >= PREFLIGHT_CACHE_MS) {
      cached = { at: now(), checks: run({ db: ctx.db, settings: ctx.getSettings(), log: ctx.log ?? console }) };
    }
    ok(res, { checks: cached.checks });
  });
}
