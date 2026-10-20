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

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** `snapshot` is the restored database (node:sqlite), inside the caller's transaction. Returns what it changed. */
export function lockDownRestored(snapshot, trust) {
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
