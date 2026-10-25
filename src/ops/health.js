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

const SOURCE_LINK = {
  youtube: '#/setup?tab=publishing',
  instagram: '#/setup?tab=publishing',
  facebook: '#/setup?tab=publishing',
  kaggle: '#/setup?tab=advanced',
  gemini: '#/setup?tab=ai',
  voice: '#/setup?tab=production&section=voice',
  disk: '#/operations',
  backup: '#/setup?tab=advanced',
};

/**
 * Check connection health for each tracked source.
 * @returns {{ source: string, label: string, status: 'green'|'amber'|'red', detail: string|null, link: string }[]}
 */
export function connectionHealth(db, secrets, settings, {
  statfs = fs.statfsSync,
  lastBackupFn = (d) => lastBackupOutcome(d),
} = {}) {
  const out = [];
  const now = Date.now();

  const push = (obj) => out.push({ link: SOURCE_LINK[obj.source] ?? '#/operations', ...obj });

  // Social accounts
  for (const [platform, label] of [['youtube', 'YouTube'], ['instagram', 'Instagram'], ['facebook', 'Facebook']]) {
    const acc = db.get('SELECT status, token_expires_at, last_error FROM accounts WHERE platform = ?', platform);
    if (!acc || acc.status !== 'connected') {
      push({ source: platform, label, status: 'red', detail: acc?.last_error ?? 'Not connected' });
      continue;
    }
    if (acc.token_expires_at) {
      const daysLeft = (new Date(acc.token_expires_at).getTime() - now) / 86_400_000;
      if (daysLeft < 0) {
        push({ source: platform, label, status: 'red', detail: 'Token expired' });
        continue;
      }
      if (daysLeft < WARN_EXPIRY_DAYS) {
        push({ source: platform, label, status: 'amber', detail: `Token expires in ${Math.ceil(daysLeft)}d` });
        continue;
      }
    }
    push({ source: platform, label, status: 'green', detail: null });
  }

  // Kaggle — amber if no token saved at all
  const secretNames = new Set(secrets.list().map((s) => s.name));
  const kaggleAny = [1, 2, 3].some((n) => secretNames.has(`kaggle_token_${n}`));
  push({ source: 'kaggle', label: 'Kaggle', status: kaggleAny ? 'green' : 'amber', detail: kaggleAny ? null : 'No token saved' });

  // Gemini — only checked when it is the active AI provider
  if (settings?.ai?.provider === 'gemini') {
    push({
      source: 'gemini', label: 'Gemini',
      status: secretNames.has('gemini_api_key') ? 'green' : 'red',
      detail: secretNames.has('gemini_api_key') ? null : 'API key missing',
    });
  }

  // Voice — only checked when the provider needs an API key
  const voiceProvider = settings?.production?.voice?.provider;
  if (voiceProvider === 'openai' || voiceProvider === 'elevenlabs') {
    const keyName = voiceProvider === 'openai' ? 'openai_api_key' : 'elevenlabs_api_key';
    push({
      source: 'voice', label: 'Voice',
      status: secretNames.has(keyName) ? 'green' : 'red',
      detail: secretNames.has(keyName) ? null : `${voiceProvider} API key missing`,
    });
  }

  // Disk
  try {
    const s = statfs(paths.data);
    const freeGb = (Number(s.bavail) * Number(s.bsize)) / 1e9;
    const status = freeGb < DISK_RED_GB ? 'red' : freeGb < DISK_AMBER_GB ? 'amber' : 'green';
    push({ source: 'disk', label: 'Disk', status, detail: `${freeGb.toFixed(1)} GB free` });
  } catch {
    push({ source: 'disk', label: 'Disk', status: 'amber', detail: 'Cannot read disk' });
  }

  // Backup
  const lb = lastBackupFn(db);
  if (!lb?.at) {
    push({ source: 'backup', label: 'Backup', status: 'red', detail: 'Never run' });
  } else {
    const ageDays = (now - new Date(lb.at).getTime()) / 86_400_000;
    const status = ageDays > BACKUP_RED_DAYS ? 'red' : ageDays > BACKUP_AMBER_DAYS ? 'amber' : 'green';
    push({ source: 'backup', label: 'Backup', status, detail: `${Math.round(ageDays)}d ago${lb.ok ? '' : ` (failed: ${lb.problem ?? '?'})`}` });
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
    const linkPart = s.link ? ` <a href="http://localhost:8787/${s.link}">Fix karo</a>` : '';
    await sendFn(`${emoji} <b>${s.label}</b>: ${s.detail ?? s.status}.${linkPart}`).catch(() => {});
  }
}
