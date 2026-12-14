// Step 0 of the v3 plan: the read-only preflight panel (GET /api/preflight). Before work starts, it says in simple English what
// would stop it: disk space under the render floor, a second drive that is not connected, missing tools, sign-ins that end
// within 7 days or have ended, Kaggle GPU hours this week, and recent AI provider failures (tool_calls). It reads only.
// Every check: { id, ok, level: 'ok' | 'warn' | 'block', message, fix }. Token values and account error texts are never shown.
import fs from 'node:fs';
import { paths } from '../config.js';
import { assertDiskSpace, MIN_FREE_BYTES } from './prune.js';
import { localTools } from '../core/local-tools.js';
import { ffmpegVersion as realFfmpegVersion } from '../media/ffmpeg.js';
import { fasterWhisperFiles } from '../media/asr-faster-whisper.js';
import { zonosTools } from '../voice/zonos-tools.js';
import { budgetMinutes as weekBudget, overBudget, usageByOwner } from '../cloud/accounts.js';
import { signInEndingAlert } from '../web/api-core.js';

const PLATFORMS = Object.freeze([['instagram', 'Instagram'], ['facebook', 'Facebook'], ['youtube', 'YouTube']]);
const AUTH_ERROR = /invalid_grant|revoked|expired/i; // the same test as the connection doctor (src/ops/health.js)
export const AI_FAIL_WARN = 3;
export const AI_FAIL_WARN_SHARE = 0.2;
const AI_WINDOW_MS = 86_400_000;
const DRIVE = /^([A-Za-z]):[\\/]/;
const ORDINALS = Object.freeze(['second', 'third', 'fourth', 'fifth', 'sixth']);
// What each check is called when it could not run (the reason goes to the log, never to the screen).
const CHECK_LABELS = Object.freeze({
  disk: 'Free space', drive: 'The extra drives', ffmpeg: 'The video tools', whisper: 'Speech reading', zonos: 'Your cloned voice',
  tokens: 'Account sign-ins', kaggle: 'The Kaggle hours', ai: 'AI calls',
});
const TOOLS_FILE = 'the tools file of the app';
const DISK_FIX = 'Free some space: clean up old files in Operations, or empty Downloads and the recycle bin. Making a video needs up to 3 GB, and making videos waits until then.';

const check = (id, level, message, fix = '') => Object.freeze({ id, ok: level === 'ok', level, message, fix: level === 'ok' ? '' : fix });
const gb = (bytes) => (bytes / 1e9).toFixed(1);

/** The data folder's disk against the render floor (assertDiskSpace's own threshold and words). */
export function diskCheck({ dir, statfs }) {
  try {
    assertDiskSpace(dir, { statfs });
  } catch (err) {
    return check('disk', 'block', err.message, DISK_FIX);
  }
  let free = Number.NaN;
  try { const s = statfs(dir); free = Number(s.bavail) * Number(s.bsize); } catch { /* unknown below */ }
  if (!Number.isFinite(free)) return check('disk', 'warn', 'Free disk space could not be read', 'Check the disk in Windows Explorer.');
  return check('disk', 'ok', `Disk: ${gb(free)} GB free (making a video needs ${gb(MIN_FREE_BYTES)} GB)`);
}

/**
 * Each other drive named in data/local-tools.json (D: for scratch, ZONOS ...): connected or not. The rows say "the second
 * drive", "the third drive" in letter order (no letter or path is shown); the id keeps the letter (drive-d).
 */
export function driveChecks({ tools, dataDir, exists }) {
  const home = DRIVE.exec(`${dataDir}\\`)?.[1]?.toUpperCase();
  const letters = [...new Set(Object.values(tools)
    .filter((v) => typeof v === 'string' && DRIVE.test(v))
    .map((v) => DRIVE.exec(v)[1].toUpperCase())
    .filter((d) => d !== home))].sort();
  return letters.map((d, i) => {
    const id = `drive-${d.toLowerCase()}`;
    const name = `The ${ORDINALS[i] ?? 'next'} drive`;
    return exists(`${d}:\\`)
      ? check(id, 'ok', `${name} is connected`)
      : check(id, 'warn', `${name} is not connected`, `Plug in ${name.toLowerCase()}. Until then some video and voice tools cannot run.`);
  });
}

export function ffmpegCheck({ version }) {
  return version()
    ? check('ffmpeg', 'ok', 'The video tools are ready')
    : check('ffmpeg', 'block', 'The video tools are missing, so videos cannot be made', 'Run the app setup again: the same setup step you ran when you first installed the app.');
}

export function whisperCheck({ ready }) {
  return ready()
    ? check('whisper', 'ok', 'Offline speech reading is ready')
    : check('whisper', 'warn', 'Offline speech reading is not set up', 'Set its program and model folder in the tools file of the app.');
}

const VOICE_ROWS = Object.freeze({
  engine: ['The voice engine files are missing on this PC', 'voice folder'],
  clip: ['Your voice clip was not found', 'voice clip folder'],
  both: ['The voice engine files and your voice clip are missing on this PC', 'voice folders'],
  unknown: ['Your cloned voice is not set up on this PC', 'voice folders'],
});

/** Which part is missing comes from the file checks (engineMissing, refMissing), never from the words of a message. */
export function zonosCheck({ zonos }) {
  const { missing, engineMissing, refMissing } = zonos();
  if (!missing.length) return check('zonos', 'ok', 'Your cloned voice is ready');
  const key = engineMissing && refMissing ? 'both' : (engineMissing ? 'engine' : (refMissing ? 'clip' : 'unknown'));
  const [message, folder] = VOICE_ROWS[key];
  return check('zonos', 'warn', message, `Check the ${folder} in ${TOOLS_FILE}. If it is on the second drive, connect that drive.`);
}

function firstSentence(text) {
  const m = /^(.+?)[.!?]\s+(.+)$/s.exec(text);
  return m ? { message: m[1], fix: m[2] } : { message: text, fix: '' };
}

/** One check per connected (or expired) account. Instagram's end date is real; YouTube's 1-hour token renews, so its error decides. */
export function tokenChecks({ accounts, now, timeZone }) {
  return PLATFORMS.flatMap(([platform, label]) => {
    const a = accounts.find((x) => x.platform === platform);
    const id = `token-${platform}`;
    if (!a || !['connected', 'expired', 'error'].includes(a.status)) return [];
    if (a.status === 'expired') return [check(id, 'block', `${label} sign-in has ended`, 'Reconnect now; it takes about 1 minute.')];
    if (a.status === 'error') return [check(id, 'block', `${label} has a connection problem`, 'Reconnect it on the Accounts page.')];
    const ending = signInEndingAlert(platform, a, now, timeZone);
    if (ending) { const s = firstSentence(ending.text); return [check(id, ending.level === 'danger' ? 'block' : 'warn', s.message, s.fix)]; }
    if (AUTH_ERROR.test(a.last_error ?? '')) return [check(id, 'block', `${label} sign-in needs renewing`, 'Reconnect it on the Accounts page.')];
    return [check(id, 'ok', `${label} sign-in is fine`)];
  });
}

/** The busiest Kaggle account's GPU hours this week (account names stay out of the text). */
export function kaggleCheck({ usage, budgetMinutes, over }) {
  const [owner, minutes] = Object.entries(usage).sort((a, b) => b[1] - a[1])[0] ?? [];
  const hours = `${((minutes ?? 0) / 60).toFixed(1)} of ${Math.round(budgetMinutes / 60)} GPU hours`;
  if (!owner) return check('kaggle', 'ok', 'Kaggle: no GPU use this week');
  return over(owner)
    ? check('kaggle', 'warn', `Kaggle GPU week nearly used up (${hours})`, 'New GPU work runs on this PC until the Kaggle week resets, or add another Kaggle account.')
    : check('kaggle', 'ok', `Kaggle: ${hours} used this week (busiest account)`);
}

/**
 * AI provider requests of the last 24 hours (tool_calls); null = no record yet. Free legs hit their quota by design and the
 * fallback chain recovers, so it warns only when at least AI_FAIL_WARN requests failed AND they are MORE than AI_FAIL_WARN_SHARE (20%) of them.
 */
export function aiCheck({ calls }) {
  if (!calls || !calls.length) return check('ai', 'ok', 'No AI calls recorded in the last 24 hours');
  const failed = calls.filter((c) => !c.ok);
  if (failed.length < AI_FAIL_WARN || failed.length / calls.length <= AI_FAIL_WARN_SHARE) return check('ai', 'ok', `AI calls in the last 24 hours: ${calls.length}, ${failed.length} failed`);
  const counts = Object.entries(failed.reduce((acc, c) => ({ ...acc, [c.provider]: (acc[c.provider] ?? 0) + 1 }), {})).sort((a, b) => b[1] - a[1]);
  return check('ai', 'warn', `${failed.length} AI calls failed in the last 24 hours (${counts.map(([p, n]) => `${p} ${n}`).join(', ')})`,
    'The app tries the other free AIs by itself. If scripts keep failing, check the keys in Settings → AI.');
}

function recentCalls(db, now) {
  try {
    return db.all("SELECT provider, ok FROM tool_calls WHERE kind = 'llm' AND cache_hit = 0 AND started_at >= ?", new Date(now - AI_WINDOW_MS).toISOString());
  } catch {
    return null; // no tool_calls table yet
  }
}

/** A check that throws becomes a warning (the panel never fails because one check did). */
function safe(id, fn, log) {
  try {
    const out = fn();
    return Array.isArray(out) ? out : [out];
  } catch (err) {
    log.warn(`preflight: the ${id} check failed (${err.message})`);
    return [check(id, 'warn', `${CHECK_LABELS[id] ?? 'A setup check'} could not be checked`, 'Restart the app and check again.')];
  }
}

/** All checks, read-only. `deps` replace the real disk, files, tools and Kaggle meter in tests. */
export function runPreflight({ db, settings, now = Date.now(), deps = {}, log = console }) {
  const d = {
    statfs: fs.statfsSync, dataDir: paths.data, exists: fs.existsSync, ffmpegVersion: () => realFfmpegVersion(), whisperReady: () => fasterWhisperFiles(),
    zonos: () => zonosTools(), kaggleUsage: (opts) => usageByOwner(db, opts), ...deps,
  };
  return [
    ...safe('disk', () => diskCheck({ dir: d.dataDir, statfs: d.statfs }), log),
    ...safe('drive', () => driveChecks({ tools: d.tools ?? localTools(), dataDir: d.dataDir, exists: d.exists }), log),
    ...safe('ffmpeg', () => ffmpegCheck({ version: d.ffmpegVersion }), log),
    ...safe('whisper', () => whisperCheck({ ready: d.whisperReady }), log),
    ...safe('zonos', () => zonosCheck({ zonos: d.zonos }), log),
    ...safe('tokens', () => tokenChecks({ accounts: db.all('SELECT platform, status, token_expires_at, last_error FROM accounts'), now, timeZone: settings.publishing.timezone }), log),
    ...safe('kaggle', () => kaggleCheck({ usage: d.kaggleUsage({ now: new Date(now) }), budgetMinutes: weekBudget(settings), over: (owner) => overBudget(db, settings, owner, { now: new Date(now) }) }), log),
    ...safe('ai', () => aiCheck({ calls: recentCalls(db, now) }), log),
  ];
}
