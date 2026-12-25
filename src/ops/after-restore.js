// What a restore changes before the restored database is installed, in the same transaction (backup.js
// applyPendingRestore): installed means locked down, and a failure leaves the current data in place.
// - Every restore: publishing stops (the emergency stop), since the database brings back old schedules.
// - A vault snapshot this app did not make (a new PC, a reinstall, or one someone put in his Google Drive) may carry
//   settings and jobs someone else chose. So also: the worker is paused, queued jobs are cancelled (a capture job
//   would open their web addresses), Telegram is unpaired (pair it again on the laptop), and an AI address that Setup
//   would refuse is removed. These are written straight into the stored JSON, not through the settings checks, so a
//   restored row those checks would reject cannot stop the lockdown.
import { checkBaseUrlChange } from '../core/local-tools.js';
import { OWNERS_KEY as KAGGLE_OWNERS_KEY } from '../cloud/accounts.js';
import { isNetworkPath } from '../core/safe-paths.js';
import { newId } from '../core/util.js';

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

// Columns that hold a file or folder path the app later opens (existsSync, realpath, ffmpeg).
const PATH_COLUMNS = {
  assets: ['path'],
  renders: ['dir', 'video_path', 'cover_path', 'srt_path', 'vtt_path', 'ass_path'],
  exports: ['dir_path'],
  media_shares: ['path'],
  tracked_links: ['video_file'],
  image_posts: ['render_dir'],
};

/**
 * Every restore: a stored path that names another computer (\\host\share, //host/share) or is not text (a BLOB comes
 * back as a Uint8Array, which fs opens) is cleared, so no later disk call can make Windows send his login hash to that
 * host (6 Dec security review). Set to '' (reads as a missing file), never NULL: code that path.resolve()s these
 * columns throws on NULL. One set-based UPDATE per column, never by rowid: a crafted table can declare its own "rowid"
 * column and make a by-rowid update match nothing. Then every value is checked again with isNetworkPath; one left over
 * throws, which refuses the restore (the caller's transaction keeps the current data).
 */
function clearNetworkPaths(snapshot) {
  let cleared = 0;
  for (const [table, columns] of Object.entries(PATH_COLUMNS)) {
    const info = snapshot.prepare(`PRAGMA table_info(${table})`).all(); // empty when an older backup has no such table
    for (const column of columns) {
      if (!info.some((c) => c.name === column)) continue;
      // the same rule as isNetworkPath: not text, or the first two characters are each / or \
      const foreign = `${column} IS NOT NULL AND (typeof(${column}) <> 'text' OR (substr(${column}, 1, 1) IN ('/', '\\') AND substr(${column}, 2, 1) IN ('/', '\\')))`;
      cleared += Number(snapshot.prepare(`UPDATE ${table} SET ${column} = '' WHERE ${foreign}`).run().changes);
      const left = snapshot.prepare(`SELECT ${column} AS value FROM ${table} WHERE ${column} IS NOT NULL`).all().filter((r) => isNetworkPath(r.value)).length;
      if (left) throw new Error(`The restored copy still has ${left} file path(s) in ${table}.${column} that point to another computer; the restore was refused`);
    }
  }
  return cleared ? [`${cleared} file path${cleared === 1 ? '' : 's'} pointing to another computer cleared`] : [];
}

/**
 * The runs a restore ends tell the approvals that waited for them (the same fullai.next job a run's end queues: src/jobs/run-back.js),
 * so such an approval is taken back and Approve is back. Queued after the restore cancels the other jobs.
 */
function tellApprovals(snapshot, ended, now) {
  for (const { kind, id, content_id: contentId } of ended) {
    snapshot.prepare(`INSERT OR IGNORE INTO jobs (id, type, payload_json, status, priority, attempts, max_attempts, run_after, idempotency_key, created_at, updated_at)
      VALUES (?, 'fullai.next', ?, 'queued', 0, 0, 3, ?, ?, ?, ?)`)
      .run(newId('job'), JSON.stringify({ contentId, step: kind === 'voice' ? 'voice_done' : 'clips_back', runId: id, ok: false }), now, `fullai.next:${kind}:${id}:failed`, now, now);
  }
}

/** `snapshot` is the restored database (node:sqlite), inside the caller's transaction. Returns what it changed. */
export function lockDownRestored(snapshot, trust) {
  const ended = [];
  const changed = lockDown(snapshot, trust, ended);
  tellApprovals(snapshot, ended, new Date().toISOString());
  return changed;
}

function lockDown(snapshot, trust, ended) {
  const now = new Date().toISOString();
  const stored = (key) => {
    const row = snapshot.prepare('SELECT value_json FROM settings WHERE key = ?').get(key);
    try {
      const value = row ? JSON.parse(row.value_json) : {};
      return isObject(value) ? value : {};
    } catch {
      return {}; // unreadable: replaced by what is written below, the rest falls back to the defaults
    }
  };
  const write = (key, value) => snapshot.prepare('INSERT INTO settings (key, value_json, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at').run(key, JSON.stringify(value), now);
  const ops = stored('ops');
  const unknown = trust !== 'local' && trust !== 'known';
  write('ops', { ...ops, emergencyStop: true, ...(unknown ? { paused: { ...(isObject(ops.paused) ? ops.paused : {}), worker: true } } : {}) });
  const changed = ['publishing stopped (emergency stop on)'];
  // Secrets never travel with a backup: the restored usernames of the Kaggle token slots may not be the tokens saved
  // here now, so they are asked again (Operations → Costs → Check accounts, or on the next Kaggle run).
  if (snapshot.prepare('DELETE FROM settings WHERE key = ?').run(KAGGLE_OWNERS_KEY).changes) changed.push('Kaggle account names to be checked again');
  changed.push(...endAiClipRuns(snapshot, now, ended));
  changed.push(...endVoiceRuns(snapshot, now, ended));
  changed.push(...clearNetworkPaths(snapshot));
  if (!unknown) return changed;

  const app = stored('app');
  const ai = isObject(app.ai) ? app.ai : {};
  const compatible = isObject(ai.openaiCompatible) ? ai.openaiCompatible : {};
  let addressOk = true;
  try {
    checkBaseUrlChange(typeof compatible.baseUrl === 'string' ? compatible.baseUrl : '');
  } catch {
    addressOk = false;
  }
  const { baseUrl, ...compatibleRest } = compatible;
  const notifications = isObject(app.notifications) ? app.notifications : {};
  write('app', {
    ...app,
    notifications: { ...notifications, telegram: { ...(isObject(notifications.telegram) ? notifications.telegram : {}), chatId: '' } },
    ...(addressOk ? {} : { ai: { ...ai, openaiCompatible: compatibleRest } }),
  });
  snapshot.prepare("DELETE FROM settings WHERE key = 'telegram_state'").run(); // its pairing code too
  const cancelled = snapshot.prepare("UPDATE jobs SET status = 'cancelled', last_error = ?, lease_owner = NULL, lease_expires_at = NULL, finished_at = ?, updated_at = ? WHERE status IN ('queued', 'paused', 'running')")
    .run('Cancelled when a snapshot this laptop did not make was restored', now, now).changes;
  return [...changed, 'worker paused', `${cancelled} queued job${cancelled === 1 ? '' : 's'} cancelled`, 'Telegram unpaired (pair it again on the laptop)', ...(addressOk ? [] : [`AI address ${String(baseUrl).slice(0, 60)} removed`])];
}

/**
 * AI clip runs (src/cloud/ai-clips.js) in a restored copy: whatever was under way when the backup was made is ended and
 * its jobs cancelled, whoever made the backup. Nothing from the copy is sent to Kaggle again, polled or deleted there;
 * a run that may have left files on Kaggle says what to look for, by hand. (A backup from before AI clips has no table.)
 */
function endAiClipRuns(snapshot, now, backs) {
  const jobs = snapshot.prepare("UPDATE jobs SET status = 'cancelled', last_error = ?, lease_owner = NULL, lease_expires_at = NULL, finished_at = ?, updated_at = ? WHERE type LIKE 'aiclips.%' AND status IN ('queued', 'paused', 'running')")
    .run('Cancelled by a restore', now, now).changes;
  if (!snapshot.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'ai_clip_runs'").get()) return [];
  const ending = "status IN ('queued', 'uploading', 'processing', 'running', 'importing') OR (status = 'cancelled' AND cleanup_json IS NULL)";
  backs.push(...snapshot.prepare(`SELECT id, content_id FROM ai_clip_runs WHERE ${ending}`).all().map((r) => ({ kind: 'clips', ...r })));
  const ended = snapshot.prepare(`UPDATE ai_clip_runs SET status = 'failed', error = ?, cleanup_json = NULL, finished_at = ?, updated_at = ?
    WHERE status IN ('queued', 'uploading', 'processing', 'running', 'importing') OR (status = 'cancelled' AND cleanup_json IS NULL)`)
    .run('Ended by a restore. If it had reached Kaggle, delete its job file (asm-clips-…) and notebook (asm-clips-run-…) in Kaggle → Your Work.', now, now).changes;
  // A clean-up still being retried is left to him as well (the list of what to delete stays on the run).
  const left = snapshot.prepare("UPDATE ai_clip_runs SET cleanup_json = json_set(cleanup_json, '$.leftToHim', json('true')), updated_at = ? WHERE cleanup_json IS NOT NULL AND json_valid(cleanup_json) AND json_extract(cleanup_json, '$.allVerified') = 0")
    .run(now).changes;
  return ended || left || jobs ? [`AI clips: ${ended + left} run(s) left for you to check on Kaggle by hand, ${jobs} job(s) cancelled`] : [];
}

/**
 * Voice runs (src/cloud/voice-runs.js) in a restored copy: whatever was active when the backup was
 * made is ended so nothing from the copy is sent to Kaggle again.
 */
function endVoiceRuns(snapshot, now, backs) {
  const jobs = snapshot.prepare("UPDATE jobs SET status = 'cancelled', last_error = ?, lease_owner = NULL, lease_expires_at = NULL, finished_at = ?, updated_at = ? WHERE type LIKE 'voice.%' AND status IN ('queued', 'paused', 'running')")
    .run('Cancelled by a restore', now, now).changes;
  if (!snapshot.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'voice_runs'").get()) return [];
  const ending = "status IN ('queued', 'transliterating', 'uploading', 'running', 'downloading') OR (status = 'cancelled' AND cleanup_json IS NULL)";
  backs.push(...snapshot.prepare(`SELECT id, content_id FROM voice_runs WHERE ${ending}`).all().map((r) => ({ kind: 'voice', ...r })));
  const ended = snapshot.prepare(`UPDATE voice_runs SET status = 'failed', error = ?, cleanup_json = NULL, finished_at = ?, updated_at = ?
    WHERE status IN ('queued', 'transliterating', 'uploading', 'running', 'downloading') OR (status = 'cancelled' AND cleanup_json IS NULL)`)
    .run('Ended by a restore. If it had reached Kaggle, delete its job file (asm-voice-…) and notebook (asm-voice-run-…) in Kaggle → Your Work.', now, now).changes;
  const left = snapshot.prepare("UPDATE voice_runs SET cleanup_json = json_set(cleanup_json, '$.leftToHim', json('true')), updated_at = ? WHERE cleanup_json IS NOT NULL AND json_valid(cleanup_json) AND json_extract(cleanup_json, '$.allVerified') = 0")
    .run(now).changes;
  return ended || left || jobs ? [`Voice runs: ${ended + left} run(s) left for you to check on Kaggle by hand, ${jobs} job(s) cancelled`] : [];
}

/** At start, once the database is open: the restore in the audit log and the app log. Never stops the start. */
export function recordRestore(db, restored, log) {
  if (!restored) return;
  try {
    db.audit('system', 'restore.applied', restored.backup, { trust: restored.trust, changed: restored.changed ?? [] });
    log?.warn(`restore applied (${restored.backup}): ${(restored.changed ?? []).join('; ')}. Lift the emergency stop in Operations when everything looks right.`);
  } catch (err) {
    log?.error?.('the restore could not be written to the audit log', { error: String(err?.message ?? err) });
  }
}
