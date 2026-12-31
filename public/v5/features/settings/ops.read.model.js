// App v5 (UI3 Settings slice C3): Settings > Operations, what the app's answers are read as. Each reader takes the raw answer of one older route
// (GET /api/jobs, /api/ops, /api/ops/health, /api/ops/pulse, /api/costs, /api/cloud/accounts, /api/cloud/batches, /api/dataflows, /api/logs) and
// returns a small frozen copy with only what the cards show, or null when the answer cannot be trusted (a damaged answer is "not known", never "ok",
// never zero). A row that is damaged is left out and counted. Names and texts are cut short and cleaned here; the views escape them.
// Pure: no DOM, no network, no timers.
import { isObject, clip, isoOf, countOf, numberOf, flagOf, baseName, plainProblem, plainLine } from './ops.text.model.js';
import { cancelsJob } from './ops.stop.model.js';
import { readOps } from './safety.model.js';

export const ROLE_KEYS = Object.freeze(['render', 'transcribe', 'clips', 'voice']);
export const SLOTS = Object.freeze([1, 2, 3]);
const JOB_ID = /^(?!\.{1,2}$)[A-Za-z0-9_.:-]{1,80}$/; // never "." or ".."
const BACKUP_NAME = /^backup-[A-Za-z0-9._-]{1,150}\.tar\.gz$/;
const STAMP = /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z$/;
/** The id of a job as the app gave it, when it is safe to put in an address; else null. */
export const jobIdOf = (v) => (typeof v === 'string' && JOB_ID.test(v) ? v : null);
const PHASES = new Map(['queued', 'running', 'succeeded', 'failed', 'paused', 'cancelled'].map((p) => [p, p]));
const HEALTH = new Map([['green', 'green'], ['amber', 'amber'], ['red', 'red']]);
const LEVELS = new Map([['error', 'error'], ['warn', 'warn'], ['warning', 'warn']]);
const ARTIFACT_KEYS = Object.freeze(['file', 'name', 'artifact', 'output']);
const MAX_LIST = 200;
const MAX_EVENTS = 50;
export const MAX_ROWS = 50;

const rowsOf = (answer, read, max = MAX_LIST) => {
  const list = Array.isArray(answer) ? answer : [];
  const rows = list.slice(0, max).map(read).filter(Boolean);
  return { rows: Object.freeze(rows), total: list.length, unreadable: Math.min(list.length, max) - rows.length };
};
const lines = (v) => (Array.isArray(v) ? v.length : null);

// ---------- Jobs ----------
const artifactOf = (result) => (isObject(result) ? ARTIFACT_KEYS.map((key) => baseName(result[key])).find(Boolean) ?? '' : '');

/** What a job works for (a run on Kaggle, a planned post or a paper reel): its checked id, needed to stop that and not only the job. */
const targetOf = (payload) => (isObject(payload) ? jobIdOf(payload.runId ?? payload.postId ?? payload.episodeId) : null);

function jobRow(j) {
  const type = isObject(j) ? clip(j.type, 60) : '';
  if (!type) return null;
  return Object.freeze({
    id: jobIdOf(j.id), // an odd id is shown but never used in a request
    type,
    phase: PHASES.get(j.status) ?? 'unknown',
    tries: Object.freeze({ done: countOf(j.attempts), max: countOf(j.max_attempts) }),
    runAfter: isoOf(j.run_after),
    changed: isoOf(j.updated_at),
    problem: plainProblem(j.last_error),
    artifact: artifactOf(j.result),
    target: targetOf(j.payload),
    title: clip(j.about?.title, 90), // the video, the picture post or the paper reel it works for
    contentId: jobIdOf(j.about?.contentId),
    askAgain: j.askAgain === true, // asked for again on its own screen: the app would refuse a retry (src/jobs/queue.js askAgainOf)
    made: isoOf(j.created_at),
    started: isoOf(j.started_at),
  });
}

/** GET /api/jobs -> { rows, total, unreadable, counts } or null when the answer is not a list. */
export function readJobs(answer) {
  if (!Array.isArray(answer)) return null;
  const got = rowsOf(answer, jobRow);
  const count = (phase) => got.rows.filter((r) => r.phase === phase).length;
  return Object.freeze({ ...got, shown: MAX_ROWS, counts: Object.freeze({ running: count('running'), waiting: count('queued'), failed: count('failed') }) });
}

// Jobs that are never tried again or cancelled from this list: they spend paid AI or the Kaggle GPU, publish, or are asked for again on their own screen
// (the app refuses several of them anyway: src/jobs/queue.js). A hidden button cannot start hidden paid or cloud work.
const NO_RETRY_PREFIX = Object.freeze(['content.', 'riso.', 'veo.', 'voice.', 'publish.', 'imagepost.publish', 'community.', 'cloud.', 'aiclips.', 'fullai.', 'reels.', 'engine.reels', 'shot.']);
const NO_RETRY_SUFFIX = /\.(?:dispatch|poll|render|collect)$/;
const starts = (type, list) => list.some((p) => type.startsWith(p));

/** A job can be tried again when it failed, was paused or was cancelled, and is not one of the paid, cloud or ask-again jobs; it can be cancelled while it waits, is paused or has failed, and only where that ends the work (ops.stop.model.js). */
export const canRetry = (row) => Boolean(row?.id) && !row.askAgain && ['failed', 'paused', 'cancelled'].includes(row.phase) && !starts(row.type, NO_RETRY_PREFIX) && !NO_RETRY_SUFFIX.test(row.type);
export const canCancel = (row) => Boolean(row?.id) && cancelsJob(row.type, row.phase);

/** GET /api/jobs/<id> -> { type, phase, events, result } or null. `result` is the job's own summary (read by backup and clean-up only). */
export function readJobDetail(answer) {
  const job = answer?.job;
  if (!isObject(job)) return null;
  const events = (Array.isArray(answer.events) ? answer.events : []).slice(-MAX_EVENTS).filter(isObject).map((e) => Object.freeze({
    at: isoOf(e.at), level: LEVELS.get(e.level) ?? 'info', text: plainLine(typeof e.message === 'string' ? e.message : ''),
  }));
  return Object.freeze({
    type: clip(job.type, 60), phase: PHASES.get(job.status) ?? 'unknown', events: Object.freeze(events),
    problem: plainProblem(job.last_error), result: isObject(job.result) ? job.result : null,
  });
}

// ---------- Health ----------
/** GET /api/ops/health -> { rows } or null. A status that is not green, amber or red is "not known". */
export function readDoctor(answer) {
  if (!Array.isArray(answer?.sources)) return null;
  const got = rowsOf(answer.sources, (s) => (isObject(s) && clip(s.label, 60)
    ? Object.freeze({ source: clip(s.source, 30), label: clip(s.label, 60), status: HEALTH.get(s.status) ?? 'unknown', detail: plainLine(s.detail) }) : null));
  return Object.freeze({ ...got, counts: Object.freeze({ good: got.rows.filter((r) => r.status === 'green').length, check: got.rows.filter((r) => r.status === 'amber').length, problem: got.rows.filter((r) => r.status === 'red').length, unknown: got.rows.filter((r) => r.status === 'unknown').length }) });
}

const pulseType = (t) => {
  const total = isObject(t) ? countOf(t.total) : null;
  if (total === null || !clip(t.type, 60)) return null;
  const failed = countOf(t.failed);
  return Object.freeze({ type: clip(t.type, 60), total, done: countOf(t.succeeded), failed, rate: total > 0 && failed !== null ? Math.round((failed / total) * 100) : null });
};

/** GET /api/ops/pulse -> { day, week, errors } or null. A fail rate is only made when the job ran (never invented). */
export function readPulse(answer) {
  if (!isObject(answer) || !Array.isArray(answer.types24h) || !Array.isArray(answer.types7d)) return null;
  const errors = (Array.isArray(answer.errorGroups) ? answer.errorGroups : []).slice(0, MAX_ROWS).filter(isObject).map((g) => Object.freeze({ type: clip(g.type, 60), problem: plainProblem(g.last_error), count: countOf(g.count) }));
  return Object.freeze({ day: rowsOf(answer.types24h, pulseType).rows, week: rowsOf(answer.types7d, pulseType).rows, errors: Object.freeze(errors) });
}

// ---------- Costs ----------
/** GET /api/costs -> numbers as the app reports them (null = not reported), or null when the answer is not an object. */
export function readCosts(answer) {
  if (!isObject(answer)) return null;
  const limits = isObject(answer.limits) ? answer.limits : {};
  const recent = (Array.isArray(answer.recent) ? answer.recent : []).slice(0, MAX_ROWS).filter(isObject).map((r) => Object.freeze({
    at: isoOf(r.at), provider: clip(r.provider, 40), operation: clip(r.operation, 60), estimate: numberOf(r.estimated_usd), actual: numberOf(r.actual_usd), cached: r.cached === 1 || r.cached === true,
  }));
  return Object.freeze({
    day: clip(answer.day, 10) || null, today: numberOf(answer.today), month: numberOf(answer.thisMonth),
    limits: Object.freeze({ daily: numberOf(limits.dailyUsd), monthly: numberOf(limits.monthlyUsd), perJob: numberOf(limits.perJobMaxUsd) }),
    recent: Object.freeze(recent),
  });
}

// ---------- Cloud accounts ----------
const slotOf = (v) => (SLOTS.includes(v) ? v : null);
const roleList = (v) => (Array.isArray(v) ? ROLE_KEYS.filter((r) => v.includes(r)) : []);

/** GET /api/cloud/accounts -> { cloudOn, budget, chosen, accounts } or null. Hours are minutes / 60, or null when not reported. */
export function readCloud(answer) {
  if (!isObject(answer) || !Array.isArray(answer.accounts)) return null;
  const budget = numberOf(answer.budgetMinutes);
  const reserve = numberOf(answer.reserveMinutes);
  const accounts = answer.accounts.filter(isObject).filter((a) => slotOf(a.slot) !== null).map((a) => {
    const minutes = numberOf(a.minutes);
    const owner = clip(a.owner, 60) || null;
    return Object.freeze({
      slot: a.slot, configured: a.configured === true, owner, does: Object.freeze(roleList(a.roles)),
      hours: minutes === null ? null : minutes / 60,
      nearly: Boolean(owner) && minutes !== null && budget !== null && reserve !== null && minutes >= budget - reserve,
    });
  });
  const chosen = isObject(answer.chosen) ? answer.chosen : {};
  return Object.freeze({
    cloudOn: flagOf(answer.cloudOn), budgetHours: budget === null ? null : budget / 60, accounts: Object.freeze(accounts),
    chosen: Object.freeze(Object.fromEntries(ROLE_KEYS.map((r) => [r, slotOf(chosen[r])]))),
  });
}

/** GET /api/cloud/batches -> { active, rows } or null. */
export function readBatches(answer) {
  if (!isObject(answer) || !Array.isArray(answer.batches)) return null;
  const got = rowsOf(answer.batches, (b) => {
    if (!isObject(b)) return null;
    const sent = Array.isArray(b.sent) ? b.sent.length : lines(b.contentIds);
    const outcomes = Array.isArray(b.result?.outcomes) ? b.result.outcomes.filter((o) => o?.status === 'imported').length : null;
    const onPc = Array.isArray(b.result?.fallback) ? b.result.fallback.length : 0;
    return Object.freeze({
      at: isoOf(b.created_at), status: clip(b.status, 20) || 'unknown', videos: sent, megabytes: numberOf(b.bytes) === null ? null : Math.round(b.bytes / 1024 ** 2),
      problem: plainProblem(b.error), imported: b.error ? null : outcomes, onPc,
    });
  }, 10);
  return Object.freeze({ active: flagOf(answer.active), rows: got.rows, unreadable: got.unreadable });
}

// ---------- Data and logs ----------
/** GET /api/dataflows -> { note, flows } or null. */
export function readFlows(answer) {
  if (!isObject(answer) || !Array.isArray(answer.flows)) return null;
  const got = rowsOf(answer.flows, (f) => (isObject(f) && clip(f.name, 80) ? Object.freeze({
    name: clip(f.name, 80), direction: plainLine(f.direction), hosts: Object.freeze((Array.isArray(f.hosts) ? f.hosts : []).slice(0, 8).map((h) => clip(h, 80)).filter(Boolean)),
    sends: plainLine(f.sends), cost: plainLine(f.cost), active: flagOf(f.active),
  }) : null));
  return Object.freeze({ note: plainLine(answer.note), rows: got.rows, unreadable: got.unreadable });
}

/** GET /api/logs -> { rows, total, shown } or null. A level the app does not use is a plain note. */
export function readLogs(answer) {
  if (!Array.isArray(answer)) return null;
  const got = rowsOf(answer, (l) => (isObject(l) ? Object.freeze({ at: isoOf(l.ts), level: LEVELS.get(l.level) ?? 'info', text: plainLine(typeof l.msg === 'string' ? l.msg : '') }) : null), MAX_ROWS);
  return Object.freeze({ ...got, total: answer.length, unreadable: got.unreadable });
}

// ---------- GET /api/ops: background work, backups and the backup folder ----------
const backupRow = (b) => (isObject(b) && typeof b.name === 'string' && BACKUP_NAME.test(b.name) ? Object.freeze({
  name: b.name, at: isoOf(b.createdAt), size: numberOf(b.size), databaseOnly: b.databaseOnly === true,
}) : null);

function vaultOf(v) {
  if (!isObject(v)) return null;
  const known = isObject(v.newestKnown) ? v.newestKnown : isObject(v.newest) && !v.newest.unreadable ? v.newest : null;
  const stamps = (Array.isArray(v.stamps) ? v.stamps : []).filter((s) => typeof s === 'string' && STAMP.test(s)).slice(0, 30);
  const newest = known && typeof known.stamp === 'string' && STAMP.test(known.stamp)
    ? Object.freeze({ stamp: known.stamp, at: isoOf(known.createdAt), files: countOf(known.uploads), bytes: numberOf(known.bytes) }) : null;
  return Object.freeze({
    configured: v.configured === true, reachable: v.reachable === true, newest, stamps: Object.freeze(stamps), count: countOf(v.count),
    stale: v.stale === true, lastFailed: isObject(v.lastError), foreign: isObject(v.newest) && v.newest.known === false,
    problem: plainProblem(v.problem),
  });
}

/** GET /api/ops -> { system, backups, vault, safety } or null when the answer is not an object. A part the app did not report is null (not known). */
export function readOpsParts(answer) {
  if (!isObject(answer)) return null;
  const list = Array.isArray(answer.backups) ? rowsOf(answer.backups, backupRow, MAX_LIST) : null;
  const last = isObject(answer.lastBackup) && flagOf(answer.lastBackup.ok) !== null
    ? Object.freeze({ ok: answer.lastBackup.ok, at: isoOf(answer.lastBackup.at), problem: plainProblem(answer.lastBackup.problem), note: plainLine(answer.lastBackup.note) }) : null;
  return Object.freeze({
    system: Object.freeze({ tickAt: isoOf(answer.lastSchedulerTick), asleep: lines(answer.sleepGaps), tickKnown: 'lastSchedulerTick' in answer }),
    backups: list ? Object.freeze({ rows: Object.freeze([...list.rows].sort((a, b) => String(b.at).localeCompare(String(a.at)))), unreadable: list.unreadable, last }) : null,
    vault: vaultOf(answer.vault),
    safety: readOps(answer), // the emergency stop and the pauses
  });
}


// ---------- Riso engine pack (shown only while the saved Riso switch is on) ----------
const PACK_NAME = /^[0-9a-f]{12}$/;
/** A pack name the app reported: 12 letters and numbers (a to f), else null. */
export const packOf = (v) => (typeof v === 'string' && PACK_NAME.test(v) ? v : null);
/** A pack name as typed: spaces and capitals are forgiven, anything else that is not 12 letters and numbers (a to f) is null. */
export const typedPackOf = (v) => (typeof v === 'string' ? packOf(v.trim().toLowerCase()) : null);

/** GET /api/settings -> true only when the saved Riso switch is exactly true, false for anything else, null when the answer has no settings at all. */
export function readRisoGate(answer) {
  if (!isObject(answer) || !isObject(answer.settings)) return null;
  return isObject(answer.settings.risoReels) && answer.settings.risoReels.enabled === true;
}

/** GET /api/riso/takes/space -> the runs no reel uses that still hold takes { count, mb, runIds } (50 at a time, the most the app deletes), or null (damaged). */
export function readTakeSpace(answer) {
  if (!isObject(answer) || !Array.isArray(answer.runs)) return null;
  const old = answer.runs.filter((r) => isObject(r) && r.inUse === false && Number(r.sizeMB) > 0 && /^rvr_[a-z0-9]+$/.test(String(r.runId))).slice(0, 50);
  const mb = old.length ? Math.max(1, Math.round(old.reduce((n, r) => n + Number(r.sizeMB), 0))) : 0;
  return Object.freeze({ count: old.length, mb, runIds: Object.freeze(old.map((r) => r.runId)) });
}

/** GET /api/riso/engine -> the active pack and whether the Riso folder is set up, or null (damaged). No pack at all is a real answer. */
export function readRisoEngine(answer) {
  if (!isObject(answer)) return null;
  const none = answer.activeSha === null || answer.activeSha === undefined;
  const sha = none ? null : packOf(answer.activeSha);
  if (!none && !sha) return null;
  return Object.freeze({ activeSha: sha, createdAt: isoOf(answer.createdAt), fileCount: countOf(answer.fileCount), scratchConfigured: answer.scratchConfigured === true });
}
