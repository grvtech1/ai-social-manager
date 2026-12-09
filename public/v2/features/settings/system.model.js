// R4-V2 P7-S1: System, pure. The emergency-stop confirm, the pause switches, the worker sentence, backups, Kaggle accounts, the job-wait
// that a backup needs. No DOM, no timers of its own (sleep is a parameter), no network. Every word comes from strings/en.js (settingsA.system).
import { STRINGS } from '../../strings/en.js';
import { dayText } from './accounts.model.js';

const T = STRINGS.settingsA.system;
const FINAL_JOB = Object.freeze(['succeeded', 'failed', 'cancelled']);
const WAIT_EVERY_MS = 3000;
const WAIT_MAX_MS = 70 * 60_000; // a first copy to a cloud drive can take this long (the v1 limit)
const fill = (template, vars) => String(template).replace(/\{(\w+)\}/g, (whole, key) => (key in vars ? String(vars[key]) : whole));
const plural = (n, forms, vars = {}) => fill(forms[n === 1 ? 'one' : 'other'], { n, ...vars });

/** The confirm for the emergency stop. Stopping is dangerous to forget (nothing goes out), so it is a danger dialog and Cancel is where focus starts. */
export function estopPlan(stopped) {
  const E = T.estop;
  if (stopped) return Object.freeze({ nextOn: false, danger: false, title: E.releaseTitle, body: E.releaseBody, confirmLabel: E.releaseConfirm, cancelLabel: E.cancel });
  return Object.freeze({ nextOn: true, danger: true, title: E.stopTitle, body: E.stopBody, confirmLabel: E.stopConfirm, cancelLabel: E.cancel });
}

const PAUSE_KEYS = Object.freeze(['worker', 'scheduler', 'paidGeneration', 'publishing']);

/** The four pause switches: { key, label, on }. */
export const pauseRows = (paused) => PAUSE_KEYS.map((key) => ({ key, label: T.pauses[key], on: Boolean(paused?.[key]) }));

/** One sentence for the background work: paused, a problem, busy, or idle. */
export function workerLine(ops) {
  const w = ops?.worker;
  if (w && w.running === false) return T.worker.paused;
  if (w?.health && w.health.ok === false) return String(w.health.problem || T.worker.problem);
  if (w?.current?.type) return fill(T.worker.busy, { job: w.current.type });
  return T.worker.idle;
}

/** 1_500_000 -> "1.5 MB", 2_340_000_000 -> "2.34 GB". */
export const sizeText = (bytes) => (bytes >= 1e9 ? `${(bytes / 1e9).toFixed(2)} GB` : `${((bytes || 0) / 1e6).toFixed(1)} MB`);

/** A vault snapshot's name is its UTC time with - for : and . (2026-10-18T02-30-00-000Z); this gives the ISO time back. */
export const stampIso = (s) => `${s.slice(0, 10)}T${s.slice(11, 13)}:${s.slice(14, 16)}:${s.slice(17, 19)}.${s.slice(20, 23)}Z`;

/** "6 Nov, 14:30" */
export function whenText(iso, timeZone) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const time = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone }).format(d);
  return `${dayText(iso, timeZone)}, ${time}`;
}

/** The backups on this laptop, newest first: { name, created, holds, size }. */
export function backupRows(backups, timeZone) {
  const list = Array.isArray(backups) ? backups : [];
  return [...list].sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))).map((b) => ({
    name: String(b.name),
    created: whenText(b.createdAt, timeZone),
    holds: b.databaseOnly ? T.backups.databaseOnly : T.backups.withRecordings,
    databaseOnly: Boolean(b.databaseOnly),
    size: sizeText(b.size),
  }));
}

/** What a finished backup says. A failed copy to the backup folder is never left out. */
export function backupSummary(r) {
  if (r?.note) return String(r.note);
  const B = T.backups;
  const here = fill(r?.databaseOnly ? B.writtenDb : B.written, { size: sizeText(r?.size) });
  const vault = r?.vault ? ` ${fill(plural(r.vault.newUploads, B.vaultNew), { size: Math.round((r.vault.newBytes || 0) / 1e6), total: r.vault.uploads })}` : '';
  return `${here}${vault}${r?.vaultError ? ` ${fill(B.vaultFailed, { error: r.vaultError })}` : ''}`;
}

const hours = (minutes) => ((minutes || 0) / 60).toFixed(1);

/** The Kaggle accounts table: { slot, user, does, used, nearlyUsed, configured }. */
export function kaggleRows(k) {
  const roleWord = (r) => T.kaggle.roles[r] ?? r;
  return (k?.accounts ?? []).map((a) => ({
    slot: a.slot,
    configured: Boolean(a.configured),
    user: a.configured ? (a.owner ?? T.kaggle.tokenSaved) : T.kaggle.noToken,
    does: a.roles?.length ? a.roles.map(roleWord).join(', ') : T.kaggle.nothing,
    used: fill(T.kaggle.used, { used: hours(a.minutes), total: hours(k.budgetMinutes) }),
    nearlyUsed: Boolean(a.owner) && a.minutes >= k.budgetMinutes - k.reserveMinutes,
  }));
}

/** The failure rate of a job type in percent, or null when it did not run (no rate is invented). */
export const failPercent = (t) => (t?.total > 0 ? Math.round((t.failed / t.total) * 100) : null);

const abortError = () => Object.assign(new Error(T.wait.stopped), { name: 'AbortError' });
const realSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Follows a job until it ends. BOUNDED: at most maxMs / everyMs + 1 requests, then a `wait_timeout` error; an aborted signal stops it at once.
 * `getJob(id)` resolves to { job }. `sleep` is a parameter so a test does not wait.
 */
export async function waitForJob(getJob, id, { everyMs = WAIT_EVERY_MS, maxMs = WAIT_MAX_MS, sleep = realSleep, signal = null } = {}) {
  for (let i = 0; i * everyMs <= maxMs; i += 1) {
    if (signal?.aborted) throw abortError();
    const { job } = await getJob(id);
    if (FINAL_JOB.includes(job.status)) return job;
    await sleep(everyMs);
  }
  throw Object.assign(new Error(T.wait.timeout), { code: 'wait_timeout' });
}

// ---------- the "Backup and Kaggle" form: field specs (labels and help are settingsA.system.fields[key]) ----------
const spec = (key, path, type, extra = {}) => Object.freeze({ key, path, type, ...extra });
const opt = (...values) => values.map((value) => ({ value, label: value }));

const DAYS = opt('Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun');

/** Limits are the server's own (src/core/settings.js), so a value the page accepts is a value the server accepts. */
export const SYSTEM_FIELDS = Object.freeze({
  backup: Object.freeze([
    spec('keep', 'backup.keep', 'number', { min: 1, max: 60 }),
    spec('dailyTime', 'backup.dailyTime', 'time'),
    spec('copyToDir', 'backup.copyToDir', 'text', { max: 260 }),
    spec('pruneRenders', 'backup.pruneRendersAfterDays', 'number', { min: 3, max: 365 }),
  ]),
  kaggle: Object.freeze([
    spec('cloudOn', 'cloud.enabled', 'switch'),
    spec('accelerator', 'cloud.accelerator', 'select', { options: opt('NvidiaTeslaT4', 'NvidiaTeslaP100', 'none') }),
    spec('batchDelay', 'cloud.batchDelayMinutes', 'number', { min: 0, max: 120 }),
    spec('maxWait', 'cloud.maxWaitMinutes', 'number', { min: 30, max: 720 }),
    spec('voiceEnhance', 'cloud.voiceEnhance', 'switch'),
    spec('fallback', 'cloud.fallbackToLaptop', 'switch'),
    spec('keepOnKaggle', 'cloud.keepOnKaggle', 'switch'),
  ]),
  clips: Object.freeze([
    spec('clipsEngine', 'aiClips.engine', 'select', { options: opt('ltx', 'h3', 'h3fast', 'wan') }),
    spec('clipsPortrait', 'aiClips.portraitSize', 'select', { options: opt('720x1280', '480x832') }),
    spec('clipsLandscape', 'aiClips.landscapeSize', 'select', { options: opt('1280x720', '832x480') }),
    spec('clipsMax', 'aiClips.maxPerRun', 'number', { min: 1, max: 12 }),
    spec('clipsMinutes', 'aiClips.maxMinutes', 'number', { min: 60, max: 600 }),
  ]),
  research: Object.freeze([
    spec('mixTutorial', 'contentMix.tutorial', 'number', { min: 0, max: 100 }),
    spec('mixNews', 'contentMix.news', 'number', { min: 0, max: 100 }),
    spec('mixExperiment', 'contentMix.experiment', 'number', { min: 0, max: 100 }),
    spec('scope', 'research.scope', 'select', { options: opt('ai_tech', 'ai') }),
    spec('researchTime', 'research.dailyTime', 'time'),
    spec('maxItems', 'research.maxItemsPerSource', 'number', { min: 1, max: 50 }),
    spec('newsAge', 'research.newsMaxAgeDays', 'number', { min: 1, max: 60 }),
    spec('trending', 'research.trendingMinHnPoints', 'number', { min: 1, max: 5000 }),
    spec('exclude', 'research.excludeTopics', 'lines'),
    spec('competitors', 'research.competitors', 'lines'),
  ]),
  reports: Object.freeze([
    spec('snapshotAges', 'analytics.snapshotAgesHours', 'lines', { numeric: true }),
    spec('reportDay', 'analytics.weeklyReportDay', 'select', { options: DAYS }),
    spec('reportTime', 'analytics.weeklyReportTime', 'time'),
    spec('minPosts', 'analytics.minPostsForComparison', 'number', { min: 2, max: 50 }),
  ]),
  riso: Object.freeze([
    spec('risoReelsEnabled', 'risoReels.enabled', 'switch'),
  ]),
});

export const ALL_SYSTEM_FIELDS = Object.freeze(Object.values(SYSTEM_FIELDS).flat());
