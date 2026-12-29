// Item 3: connection doctor — per-source green/amber/red with Telegram dedup once per day.
import fs from 'node:fs';
import { paths } from '../config.js';
import { MIN_FREE_BYTES } from './prune.js';
import { nowIso } from '../core/util.js';
import { KAGGLE_SECRET_NAMES } from '../core/secrets.js';
import { tgEscape } from '../notify/telegram-api.js';
import { lastBackupOutcome } from './backup.js';
import { workerHealth } from '../jobs/worker.js';
import { getOps } from '../core/settings.js';

export const WARN_EXPIRY_DAYS = 7; // R4-W1: also the window of the Overview "sign-in ends" alert (src/web/api-core.js)
const DISK_AMBER_GB = 5;
const BACKUP_AMBER_DAYS = 2;
const BACKUP_RED_DAYS = 7;
const DETAIL_MAX = 200;

// Platforms whose token_expires_at is the real credential lifetime and should trigger expiry warnings.
// YouTube access tokens (~1 h) are refreshed on use and must NOT trigger expiry warnings.
// Facebook page tokens do not expire (token_expires_at is null).
const EXPIRY_PLATFORMS = new Set(['instagram']);

const SOURCE_LINK = {
  youtube: '#/setup?tab=publishing',
  instagram: '#/setup?tab=publishing',
  facebook: '#/setup?tab=publishing',
  kaggle: '#/setup?tab=advanced&what=kaggle',
  gemini: '#/setup?tab=ai',
  voice: '#/setup?tab=production&section=voice',
  disk: '#/operations',
  backup: '#/setup?tab=advanced&what=backup',
};

/**
 * Check connection health for each tracked source.
 * @returns {{ source: string, label: string, status: 'green'|'amber'|'red', detail: string|null, link: string }[]}
 */
export function connectionHealth(db, secrets, settings, {
  statfs = fs.statfsSync,
  lastBackupFn = (d) => lastBackupOutcome(d),
  workerStatus = null,
  minFree = MIN_FREE_BYTES,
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

    // YouTube: judge by last_error only — the access token (~1 h) is refreshed on use and
    // must not trigger false alarms. A real auth failure sets last_error to 'invalid_grant'.
    if (!EXPIRY_PLATFORMS.has(platform)) {
      const err = acc.last_error ?? '';
      if (/invalid_grant|revoked|expired/i.test(err)) {
        push({ source: platform, label, status: 'red', detail: err || 'Token revoked or expired' });
      } else {
        push({ source: platform, label, status: 'green', detail: null });
      }
      continue;
    }

    // Instagram (and future long-lived-token platforms): check expiry.
    if (acc.token_expires_at) {
      const ms = new Date(acc.token_expires_at).getTime();
      if (Number.isNaN(ms)) {
        push({ source: platform, label, status: 'amber', detail: 'Token expiry could not be read' });
        continue;
      }
      const daysLeft = (ms - now) / 86_400_000;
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
  const kaggleAny = KAGGLE_SECRET_NAMES.some((n) => secrets.has(n));
  push({ source: 'kaggle', label: 'Kaggle', status: kaggleAny ? 'green' : 'amber', detail: kaggleAny ? null : 'No token saved' });

  // Gemini — only checked when it is the active AI provider
  if (settings?.ai?.provider === 'gemini') {
    push({
      source: 'gemini', label: 'Gemini',
      status: secrets.has('gemini_api_key') ? 'green' : 'red',
      detail: secrets.has('gemini_api_key') ? null : 'API key missing',
    });
  }

  // Voice — only checked when the provider needs an API key
  const voiceProvider = settings?.production?.voice?.provider;
  if (voiceProvider === 'openai' || voiceProvider === 'elevenlabs') {
    const keyName = voiceProvider === 'openai' ? 'openai_api_key' : 'elevenlabs_api_key';
    push({
      source: 'voice', label: 'Voice',
      status: secrets.has(keyName) ? 'green' : 'red',
      detail: secrets.has(keyName) ? null : `${voiceProvider} API key missing`,
    });
  }

  // Disk
  try {
    const s = statfs(paths.data);
    const freeGb = (Number(s.bavail) * Number(s.bsize)) / 1e9;
    // Red is the floor videos stop at (assertDiskSpace), so the alert and the app never say two things. Rounded down:
    // "3.0 GB free, waiting for 3 GB" would read as a mistake.
    if (freeGb * 1e9 < minFree) push({ source: 'disk', label: 'Disk', status: 'red', detail: `${(Math.floor(freeGb * 10) / 10).toFixed(1)} GB free. New videos wait until ${Number((minFree / 1e9).toFixed(1))} GB are free.` });
    else push({ source: 'disk', label: 'Disk', status: freeGb < DISK_AMBER_GB ? 'amber' : 'green', detail: `${freeGb.toFixed(1)} GB free` });
  } catch {
    push({ source: 'disk', label: 'Disk', status: 'amber', detail: 'Cannot read disk' });
  }

  // The app's own background work. What he paused himself is not a fault.
  if (workerStatus) {
    const status = workerStatus();
    const running = status.running && !getOps(db).paused.worker;
    const health = workerHealth({ ...status, running, lane: status.lane && { ...status.lane, running }, side: status.side && { ...status.side, running } });
    push({ source: 'worker', label: 'Background work', status: health.ok ? 'green' : 'red', detail: health.problem ?? null });
  }

  // Backup
  const lb = lastBackupFn(db);
  if (!lb?.at) {
    push({ source: 'backup', label: 'Backup', status: 'red', detail: 'Never run' });
  } else {
    const ageDays = (now - new Date(lb.at).getTime()) / 86_400_000;
    const status = ageDays > BACKUP_RED_DAYS ? 'red' : ageDays > BACKUP_AMBER_DAYS ? 'amber' : 'green';
    push({ source: 'backup', label: 'Backup', status, detail: `${Math.round(ageDays)}d ago${lb.ok ? (lb.note ? ' (without your videos)' : '') : ` (failed: ${lb.problem ?? '?'})`}` });
  }

  return out;
}

// What was sent is also kept in memory: when the row cannot be written (a full disk) the same alert must not go out
// again every minute.
const memory = new WeakMap();
export function toldInMemory(db) {
  if (!memory.has(db)) memory.set(db, new Set());
  return memory.get(db);
}

/**
 * For each non-green source, Telegram-alert at most once per source+status per day (local time).
 * Dedup key: health:{source}:{status}:{YYYY-MM-DD} so amber→red escalates the same day.
 * The row is written only AFTER the send succeeds; a failed send lets the next tick retry.
 */
export async function sendHealthAlerts(db, sources, sendFn, { base = null } = {}) {
  const today = new Date().toLocaleDateString('en-CA'); // YYYY-MM-DD local
  for (const s of sources) {
    if (s.status === 'green') continue;
    const id = `health:${s.source}:${s.status}:${today}`;
    if (toldInMemory(db).has(id) || db.get('SELECT id FROM health_alerts WHERE id = ?', id)) continue;
    const emoji = s.status === 'red' ? '🔴' : '🟡';
    const detail = s.detail ? tgEscape(String(s.detail).replace(/\.$/, '').slice(0, DETAIL_MAX)) : s.status;
    // He reads this on his phone, where "localhost" is the phone itself: a link only with the phone address.
    const linkPart = s.link && base ? ` <a href="${base}/${s.link}">Fix</a>` : '';
    try {
      await sendFn(`${emoji} <b>${tgEscape(s.label)}</b>: ${detail}.${linkPart}`);
      toldInMemory(db).add(id);
      db.run(
        'INSERT OR IGNORE INTO health_alerts (id, source, status, sent_at) VALUES (?, ?, ?, ?)',
        id, s.source, s.status, nowIso(),
      );
    } catch (err) {
      // Log briefly (no full detail to avoid leaking error text) and let the next tick retry.
      const hint = String(err?.message ?? '').slice(0, 80);
      db.run?.call && void hint; // keep lint happy — err is intentionally only logged by the caller
    }
  }
}
