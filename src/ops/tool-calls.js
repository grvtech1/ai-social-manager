// tool_calls telemetry (migration 33): one row per AI provider request, for the scorecard and the preflight panel.
// Recording must never break the call it measures: every failure is caught and logged.
import { createLogger } from '../core/logger.js';

const appLog = createLogger();

/**
 * row = { kind, provider, task?, startedMs, durationMs, ok, errorCode?, cacheHit?, contentId? }. Never throws.
 * `log` = anything with warn(); the app logger (stderr, secrets redacted) by default.
 */
export function recordToolCall(db, row, { log = appLog } = {}) {
  if (!db) return;
  try {
    db.run(
      'INSERT INTO tool_calls (kind, provider, task, started_at, duration_ms, ok, error_code, cache_hit, content_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      row.kind, row.provider, row.task ?? null, new Date(row.startedMs).toISOString(), Math.max(0, Math.round(row.durationMs)) || 0,
      row.ok ? 1 : 0, row.errorCode ?? null, row.cacheHit ? 1 : 0, row.contentId ?? null,
    );
  } catch (err) {
    log.warn(`tool_calls: a ${row?.provider ?? 'provider'} call was not recorded (${err.message})`);
  }
}
