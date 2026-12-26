// Disk housekeeping. Renders take ~20-60 MB each and every edit makes a new one, so old,
// unusable render folders are deleted after N days. A folder is KEPT when any render that uses
// it (reused renders share their source's folder) belongs to a current version, an active
// approval, or a post, or when the current version's render job will copy it (a finished reel).
// Backups are never touched here; old exports and daily logs expire (below).
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../config.js';
import { nowIso } from '../core/util.js';
import { MissingRequirementError } from '../core/errors.js';
import { dropIntermediates } from '../media/render-files.js';

function dirSize(dir) {
  let total = 0;
  for (const f of fs.readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (f.isFile()) total += fs.statSync(path.join(f.parentPath ?? f.path, f.name)).size;
  }
  return total;
}

/**
 * Renders still marked as running when the app starts were interrupted (a crash, a forced stop, a lost lease): they
 * are marked failed and their working files are cleared, so the folder no longer counts as in use for ever.
 * Returns how many.
 */
export function markInterruptedRenders(db, { now = new Date() } = {}) {
  const stale = db.all("SELECT id, dir, status FROM renders WHERE status IN ('running', 'previewing', 'range_previewing')");
  for (const r of stale) {
    const failedStatus = r.status === 'previewing' ? 'preview_failed' : r.status === 'range_previewing' ? 'range_preview_failed' : 'failed';
    db.run('UPDATE renders SET status = ?, error = ?, finished_at = ? WHERE id = ?', failedStatus, 'Interrupted: the app stopped while it rendered', now.toISOString(), r.id);
    try {
      dropIntermediates(r.dir, { keepText: true });
    } catch {
      // the next prune removes the folder anyway
    }
  }
  return stale.length;
}

export function pruneRenders(db, { olderThanDays, now = new Date(), dryRun = false }) {
  const cutoff = new Date(now.getTime() - olderThanDays * 86_400_000).toISOString();
  const inUse = new Set(
    db.all(
      `SELECT r.dir FROM renders r JOIN content_items c ON c.current_version_id = r.version_id
          WHERE c.state != 'cancelled'
            AND r.status NOT IN ('preview','previewing','preview_failed','range_preview','range_previewing','range_preview_failed')
       UNION SELECT r.dir FROM renders r JOIN approvals a ON a.render_id = r.id WHERE a.revoked_at IS NULL
       UNION SELECT r.dir FROM renders r JOIN approvals a ON a.render_id = r.id JOIN posts p ON p.approval_id = a.id
       UNION SELECT r.dir FROM content_items c JOIN jobs j ON j.idempotency_key = 'render:' || c.current_version_id JOIN renders r ON r.id = json_extract(j.payload_json, '$.keepRender')
          WHERE c.state != 'cancelled'
       UNION SELECT dir FROM renders WHERE created_at >= ? OR status IN ('running', 'range_previewing')`,
      cutoff
    ).map((r) => path.resolve(r.dir))
  );
  const candidates = db.all("SELECT id, dir FROM renders WHERE created_at < ? AND status IN ('succeeded', 'failed', 'preview', 'previewing', 'preview_failed', 'range_preview', 'range_previewing', 'range_preview_failed') AND dir IS NOT NULL", cutoff);
  const base = path.resolve(paths.media) + path.sep;
  let freedBytes = 0;
  let skipped = 0;
  const removed = [];
  for (const r of candidates) {
    const dir = path.resolve(r.dir);
    if (inUse.has(dir) || !dir.startsWith(base)) continue;
    // One folder Windows holds (a player, a virus scan) does not stop the rest: it keeps its row and is tried tomorrow.
    try {
      if (fs.existsSync(dir)) {
        const size = dirSize(dir);
        if (!dryRun) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 });
        freedBytes += size;
      }
      removed.push(r.id);
    } catch {
      skipped += 1;
    }
  }
  if (!dryRun && removed.length) {
    db.tx(() => {
      for (const id of removed) db.run("UPDATE renders SET status = 'pruned', finished_at = COALESCE(finished_at, ?) WHERE id = ?", nowIso(), id);
    });
  }
  // Voice previews are cheap to regenerate.
  const previews = path.join(paths.media, 'previews');
  if (!dryRun && fs.existsSync(previews)) {
    for (const f of fs.readdirSync(previews)) {
      const file = path.join(previews, f);
      try {
        if (fs.statSync(file).mtime.toISOString() < cutoff) fs.rmSync(file, { force: true });
      } catch {
        // held by another program: the next clean-up takes it
      }
    }
  }
  return { removedRenders: removed.length, skipped, freedMB: Math.round(freedBytes / 1e6), dryRun };
}

/** Renders kept only because their video is posted: counted (for a button later), never removed by the app. */
export function reclaimableRenders(db) {
  return db.get(`SELECT COUNT(DISTINCT r.id) AS n FROM renders r
      JOIN approvals a ON a.render_id = r.id JOIN posts p ON p.approval_id = a.id
    WHERE r.status = 'succeeded' AND p.state = 'published' AND NOT EXISTS (SELECT 1 FROM posts o
      WHERE o.content_id = r.content_id AND o.state IN ('pending', 'scheduled', 'scheduled_remote', 'uploading', 'processing_remote', 'needs_reconciliation'))`).n;
}

// The app's own daily logs and the export folders (copies made for upload; an approved video
// can be exported again) are kept this long.
const LOG_KEEP_DAYS = 30;
const EXPORT_KEEP_DAYS = 60;
// Working files of jobs that were cut short (a check, a download); a running job is never this old.
const TMP_KEEP_DAYS = 1;
const DAILY_LOG = /^app-\d{4}-\d{2}-\d{2}\.jsonl$/;
// The freeze log (src/ops/freeze-log.js): a few lines a day for 7 days, read once, kept 14 days.
const FREEZE_LOG_KEEP_DAYS = 14;
const FREEZE_LOG = /^freeze-\d{4}-\d{2}-\d{2}\.jsonl$/;

/** Removes the entries of `dir` that `match` and were last changed before the cutoff; returns their paths. */
function removeOlder(dir, { olderThanDays, match = () => true, now, dryRun }) {
  if (!fs.existsSync(dir)) return [];
  const cutoff = now.getTime() - olderThanDays * 86_400_000;
  const removed = [];
  for (const name of fs.readdirSync(dir)) {
    const entry = path.join(dir, name);
    try {
      if (!match(name) || fs.statSync(entry).mtimeMs >= cutoff) continue;
      if (!dryRun) fs.rmSync(entry, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 });
      removed.push(entry);
    } catch {
      // held by another program: it stays for the next clean-up, the rest goes now
    }
  }
  return removed;
}

/**
 * Daily logs older than 30 days, export folders older than 60 days (with their rows, so the
 * Studio does not list a removed export) and leftover working files: how many of each.
 */
export function pruneLogsAndExports({ db = null, now = new Date(), dryRun = false } = {}) {
  const exports = removeOlder(paths.exports, { olderThanDays: EXPORT_KEEP_DAYS, now, dryRun });
  if (db && !dryRun) for (const dir of exports) db.run('DELETE FROM exports WHERE dir_path = ?', dir);
  return {
    logs: removeOlder(paths.logs, { olderThanDays: LOG_KEEP_DAYS, match: (n) => DAILY_LOG.test(n), now, dryRun }).length
      + removeOlder(paths.logs, { olderThanDays: FREEZE_LOG_KEEP_DAYS, match: (n) => FREEZE_LOG.test(n), now, dryRun }).length,
    exports: exports.length,
    // A staged restore waits in tmp until the next start, however long that takes.
    tmp: removeOlder(paths.tmp, { olderThanDays: TMP_KEEP_DAYS, match: (n) => n !== 'restore-staging', now, dryRun }).length,
  };
}

// A render writes several hundred MB of working files (a studio cut-out alone ~230 MB).
// ASM_MIN_FREE_BYTES lowers it for the tests only (their renders are a few MB, in a throw-away folder).
// The backup vault keeps to the same floor while Google Drive holds its new files on this laptop (vault.js).
export const MIN_FREE_BYTES = Number(process.env.ASM_MIN_FREE_BYTES) > 0 ? Number(process.env.ASM_MIN_FREE_BYTES) : 3e9;

export const TOOL_CALLS_KEEP_DAYS = 90;
export const CATCH_UP_KEEP_DAYS = 30; // an offer lasts 12 hours; an older row only takes space

/**
 * Prune high-volume, non-security tables (job_events, ai_cache, health_alerts) older than
 * `olderThanDays`; tool_calls (the scorecard's telemetry) are kept TOOL_CALLS_KEEP_DAYS and catch-up offers CATCH_UP_KEEP_DAYS instead.
 * The audit_log is never pruned in bulk because it contains the security trail
 * (backup.verified, secret.*, account.*, telegram.*, restore.*, settings.update, keyword_dm.*,
 * cover.*, asset.privacy_*) that backup retention and restore-drill logic depends on.
 * Writes a db.pruned audit row and wraps all deletes in one transaction.
 * Returns row counts deleted per table.
 */
export function pruneDbTables(db, { olderThanDays, now = new Date() } = {}) {
  const cutoff = new Date(now.getTime() - olderThanDays * 86_400_000).toISOString();
  const toolCallsCutoff = new Date(now.getTime() - TOOL_CALLS_KEEP_DAYS * 86_400_000).toISOString();
  const del = (table, col, before = cutoff) => db.run(`DELETE FROM ${table} WHERE ${col} < ?`, before).changes ?? 0;
  let jobEvents = 0;
  let aiCache = 0;
  let healthAlerts = 0;
  let toolCalls = 0;
  let catchUpOffers = 0;
  const catchUpCutoff = new Date(now.getTime() - CATCH_UP_KEEP_DAYS * 86_400_000).toISOString();
  db.tx(() => {
    jobEvents = del('job_events', 'at');
    aiCache = del('ai_cache', 'created_at');
    healthAlerts = del('health_alerts', 'sent_at');
    toolCalls = del('tool_calls', 'started_at', toolCallsCutoff);
    catchUpOffers = del('catch_up_offers', 'created_at', catchUpCutoff);
  });
  db.audit('system', 'db.pruned', null, { olderThanDays, jobEvents, aiCache, healthAlerts, toolCalls, catchUpOffers, cutoff });
  return { jobEvents, aiCache, healthAlerts, toolCalls, catchUpOffers };
}

const RENDER_DISK_HINT = 'Free some space: Operations → clean up old renders, or empty Downloads and the recycle bin. A render or a join of your takes needs up to 3 GB.';

/**
 * Refuse to start a render on a nearly full disk (it would fail half-way and could stop SQLite writing).
 * Other work (publishing) passes its own smaller floor and hint; `retryable` lets its job try again later.
 */
export function assertDiskSpace(dir, { statfs = fs.statfsSync, minBytes = MIN_FREE_BYTES, hint = RENDER_DISK_HINT, retryable = false } = {}) {
  let free;
  try {
    const s = statfs(dir);
    free = Number(s.bavail) * Number(s.bsize);
  } catch {
    return; // this system cannot say: carry on
  }
  if (Number.isFinite(free) && free < minBytes) {
    throw Object.assign(new MissingRequirementError(`The disk is nearly full (${(free / 1e9).toFixed(1)} GB free)`, hint), { retryable });
  }
}
