// Item 3: connection doctor — per-source green/amber/red with Telegram dedup once per day.
import fs from 'node:fs';
import { paths } from '../config.js';
import { nowIso } from '../core/util.js';
import { lastBackupOutcome } from './backup.js';

const WARN_EXPIRY_DAYS = 7;
const DISK_AMBER_GB = 5;
const DISK_RED_GB = 2;
const BACKUP_AMBER_DAYS = 2;
const BACKUP_RED_DAYS = 7;

/**
 * Check connection health for each tracked source.
 * @returns {{ source: string, label: string, status: 'green'|'amber'|'red', detail: string|null }[]}
 */
export function connectionHealth(db, secrets, settings, {
  statfs = fs.statfsSync,
  lastBackupFn = (d) => lastBackupOutcome(d),
} = {}) {
  const out = [];
  const now = Date.now();

  // Social accounts
  for (const [platform, label] of [['youtube', 'YouTube'], ['instagram', 'Instagram'], ['facebook', 'Facebook']]) {
    const acc = db.get('SELECT status, token_expires_at, last_error FROM accounts WHERE platform = ?', platform);
    if (!acc || acc.status !== 'connected') {
      out.push({ source: platform, label, status: 'red', detail: acc?.last_error ?? 'Not connected' });
      continue;
    }
    if (acc.token_expires_at) {
      const daysLeft = (new Date(acc.token_expires_at).getTime() - now) / 86_400_000;
      if (daysLeft < 0) {
        out.push({ source: platform, label, status: 'red', detail: 'Token expired' });
        continue;
      }
      if (daysLeft < WARN_EXPIRY_DAYS) {
        out.push({ source: platform, label, status: 'amber', detail: `Token expires in ${Math.ceil(daysLeft)}d` });
        continue;
      }
    }
    out.push({ source: platform, label, status: 'green', detail: null });
  }

  // Kaggle — amber if no token saved at all
  const secretNames = new Set(secrets.list().map((s) => s.name));
  const kaggleAny = [1, 2, 3].some((n) => secretNames.has(`kaggle_token_${n}`));
  out.push({ source: 'kaggle', label: 'Kaggle', status: kaggleAny ? 'green' : 'amber', detail: kaggleAny ? null : 'No token saved' });

  // Gemini — only checked when it is the active AI provider
  if (settings?.ai?.provider === 'gemini') {
    out.push({
      source: 'gemini', label: 'Gemini',
      status: secretNames.has('gemini_api_key') ? 'green' : 'red',
      detail: secretNames.has('gemini_api_key') ? null : 'API key missing',
    });
  }

  // Disk
  try {
    const s = statfs(paths.data);
    const freeGb = (Number(s.bavail) * Number(s.bsize)) / 1e9;
    const status = freeGb < DISK_RED_GB ? 'red' : freeGb < DISK_AMBER_GB ? 'amber' : 'green';
    out.push({ source: 'disk', label: 'Disk', status, detail: `${freeGb.toFixed(1)} GB free` });
  } catch {
    out.push({ source: 'disk', label: 'Disk', status: 'amber', detail: 'Cannot read disk' });
  }

  // Backup
  const lb = lastBackupFn(db);
  if (!lb?.at) {
    out.push({ source: 'backup', label: 'Backup', status: 'red', detail: 'Never run' });
  } else {
    const ageDays = (now - new Date(lb.at).getTime()) / 86_400_000;
    const status = ageDays > BACKUP_RED_DAYS ? 'red' : ageDays > BACKUP_AMBER_DAYS ? 'amber' : 'green';
    out.push({ source: 'backup', label: 'Backup', status, detail: `${Math.round(ageDays)}d ago${lb.ok ? '' : ` (failed: ${lb.problem ?? '?'})`}` });
  }

  return out;
}

/**
 * For each non-green source, Telegram-alert at most once today.
 * Dedup key: health:{source}:{YYYY-MM-DD} in health_alerts table.
 */
export async function sendHealthAlerts(db, sources, sendFn) {
  const today = new Date().toISOString().slice(0, 10);
  for (const s of sources) {
    if (s.status === 'green') continue;
    const id = `health:${s.source}:${today}`;
    if (db.get('SELECT id FROM health_alerts WHERE id = ?', id)) continue;
    db.run(
      'INSERT OR IGNORE INTO health_alerts (id, source, status, sent_at) VALUES (?, ?, ?, ?)',
      id, s.source, s.status, nowIso(),
    );
    const emoji = s.status === 'red' ? '🔴' : '🟡';
    await sendFn(`${emoji} <b>${s.label}</b>: ${s.detail ?? s.status}. Check Operations → Connection Doctor.`).catch(() => {});
  }
}
