// Item 4: ops pulse — per-job-type success/failure rates, error fingerprints, Telegram dedup.
import { toldInMemory } from './health.js';
import { nowIso } from '../core/util.js';
import { tgEscape } from '../notify/telegram-api.js';

const ALERT_FAIL_RATE = 0.30;
const ALERT_MIN_RUNS = 5;

/**
 * Compute job success/failure rates for 24h and 7d windows, plus error fingerprints.
 * @returns {{ types24h, types7d, errorGroups }}
 */
export function jobPulse(db) {
  const ago24h = new Date(Date.now() - 86_400_000).toISOString();
  const ago7d = new Date(Date.now() - 7 * 86_400_000).toISOString();

  const statsByWindow = (since) => db.all(
    `SELECT type,
            COUNT(*) AS total,
            SUM(CASE WHEN status = 'succeeded' THEN 1 ELSE 0 END) AS succeeded,
            SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed
     FROM jobs WHERE status IN ('succeeded', 'failed') AND finished_at >= ?
     GROUP BY type ORDER BY total DESC`,
    since,
  );

  const errorGroups = db.all(
    `SELECT type, last_error, COUNT(*) AS count
     FROM jobs WHERE status = 'failed' AND finished_at >= ?
     GROUP BY type, last_error ORDER BY count DESC`,
    ago24h,
  );

  return { types24h: statsByWindow(ago24h), types7d: statsByWindow(ago7d), errorGroups };
}

/** Return job types in the 24h window with ≥30% fail rate over ≥5 total runs. */
export function pulseAlerts(pulse) {
  return pulse.types24h.filter((t) => t.total >= ALERT_MIN_RUNS && t.failed / t.total >= ALERT_FAIL_RATE);
}

/**
 * Send Telegram alerts for flagged job types, at most once per type per day (local time).
 * Dedup key: pulse:{type}:{YYYY-MM-DD} in health_alerts table.
 * The row is written only AFTER the send succeeds; a failed send lets the next tick retry.
 */
export async function sendPulseAlerts(db, alerts, sendFn) {
  const today = new Date().toLocaleDateString('en-CA'); // YYYY-MM-DD local
  for (const a of alerts) {
    const id = `pulse:${a.type}:${today}`;
    if (toldInMemory(db).has(id) || db.get('SELECT id FROM health_alerts WHERE id = ?', id)) continue;
    const pct = Math.round((a.failed / a.total) * 100);
    try {
      await sendFn(`🔴 <b>${tgEscape(a.type)}</b>: ${pct}% fail rate (${a.failed}/${a.total} in 24h). Check Operations → Ops Pulse.`);
      toldInMemory(db).add(id);
      db.run(
        'INSERT OR IGNORE INTO health_alerts (id, source, status, sent_at) VALUES (?, ?, ?, ?)',
        id, a.type, 'red', nowIso(),
      );
    } catch {
      // Retry on next tick — do not log per-tick to avoid flooding the log.
    }
  }
}
