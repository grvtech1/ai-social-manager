// tool_calls telemetry (migration 33): one row per AI provider request, for the scorecard and the preflight panel.
// Recording must never break the call it measures: every failure is caught and logged.
import { createLogger } from '../core/logger.js';

const appLog = createLogger();

/**
 * row = { kind, provider, task?, startedMs, durationMs, ok, errorCode?, failClass?, httpStatus?, cacheHit?, contentId? }. Never throws.
 * `log` = anything with warn(); the app logger (stderr, secrets redacted) by default.
 */
export function recordToolCall(db, row, { log = appLog } = {}) {
  if (!db) return;
  try {
    db.run(
      'INSERT INTO tool_calls (kind, provider, task, started_at, duration_ms, ok, error_code, fail_class, http_status, cache_hit, content_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      row.kind, row.provider, row.task ?? null, new Date(row.startedMs).toISOString(), Math.max(0, Math.round(row.durationMs)) || 0,
      row.ok ? 1 : 0, row.errorCode ?? null, row.failClass ?? null, row.httpStatus ?? null, row.cacheHit ? 1 : 0, row.contentId ?? null,
    );
  } catch (err) {
    log.warn(`tool_calls: a ${row?.provider ?? 'provider'} call was not recorded (${err.message})`);
  }
}

export const AI_FAILURE_DAYS = 7;

/** The failed requests of the last `days` days per service, by class: [{ provider, counts }]. 'unknown' = stored before the class was. */
export function aiFailureSummary(db, { now = Date.now(), days = AI_FAILURE_DAYS } = {}) {
  const rows = db.all(
    "SELECT provider, COALESCE(fail_class, 'unknown') AS cls, COUNT(*) AS n FROM tool_calls WHERE kind = 'llm' AND started_at >= ? AND ok = 0 GROUP BY provider, cls ORDER BY provider, n DESC, cls",
    new Date(now - days * 86_400_000).toISOString(),
  );
  return [...new Set(rows.map((r) => r.provider))].map((provider) => ({
    provider, counts: Object.fromEntries(rows.filter((r) => r.provider === provider).map((r) => [r.cls, r.n])),
  }));
}
