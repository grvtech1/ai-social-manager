// App v5 (UI3 Settings slice C3): Settings > Operations, the pure side of what the cards may DO. Every change goes through the older screen's own calls
// (POST /api/jobs/run/<type>, /api/jobs/<id>/retry | cancel, /api/ops/backup, /api/ops/backup/verify | delete, /api/ops/restore, /api/ops/backup/vault/verify |
// restore, /api/cloud/accounts/check, /api/cloud/check, PUT /api/settings for the cloud accounts). This file decides what the page may offer and send:
//   - an action is a PLAN made from the list the app last reported (a job, a backup or a copy that is not on that list has no plan), never from the screen;
//   - every plan carries what it touches and what happens, for the confirm that always comes first;
//   - a phone is offered no action (the app refuses all of them for a phone anyway): its plans are not allowed and have no request. The one
//     exception is deleting the films of posted videos (ops.films.model.js, phoneToo);
//   - the second, explicit step of a restore from an unknown copy (trustUnknown) exists only after the app asked for it;
//   - the words of an error come from its code, never from the app's own sentence; a failure never says "nothing changed" unless it is the app's refusal.
// Pure: no DOM, no network, no timers.
import { operations as S } from '../../strings/en.operations.js';
import { fill, plural, whenText, sizeText, isObject, countOf, plainProblem, plainLine } from './ops.text.model.js';
import { ROLE_KEYS, SLOTS, canRetry, canCancel, packOf, typedPackOf } from './ops.read.model.js';
import { stopPlan, jobName } from './ops.stop.model.js';
import { linksPlan, scriptsPlan, weekPlan } from './ops.routines.model.js';
import { filmsPlan } from './ops.films.model.js';

/** The three sheets of the page, each with its rows in order: what goes on now, what he can start, and what he can look up. */
export const SHEETS = Object.freeze([
  Object.freeze({ id: 'now', parts: Object.freeze(['jobs', 'system']) }),
  Object.freeze({ id: 'start', parts: Object.freeze(['scripts', 'week', 'links', 'backups', 'run', 'cleanup', 'takes', 'riso']) }),
  Object.freeze({ id: 'look', parts: Object.freeze(['health', 'vault', 'costs', 'cloud', 'data']) }),
]);
export const PART_IDS = Object.freeze(SHEETS.flatMap((s) => s.parts));
/** The parts a link may bring into view (#/settings/operations?field=<part>): looked up in a Map, never as a property. */
const PARTS = new Map(PART_IDS.map((id) => [id, id]));
export const partOf = (id) => (typeof id === 'string' ? PARTS.get(id) ?? null : null);

/** The jobs started with a plain "Run": the older screen's list less planning.autodraft. That one makes videos, so it has a card of its own whose question says how many, what follows and what it uses (ops.routines.model.js). Pinned by a test. */
export const RUNNABLE = Object.freeze(['research.run', 'report.weekly', 'ops.backup', 'accounts.refresh', 'experiments.analyze']);
const RUN_NAMES = new Map(Object.entries(S.jobs.names));
const SLOT_SET = new Set(SLOTS);

export const OPS_PATHS = Object.freeze({
  jobs: '/api/jobs', ops: '/api/ops', health: '/api/ops/health', pulse: '/api/ops/pulse', costs: '/api/costs',
  cloud: '/api/cloud/accounts', batches: '/api/cloud/batches', flows: '/api/dataflows', logs: '/api/logs', settings: '/api/settings', riso: '/api/riso/engine', takes: '/api/riso/takes/space', films: '/api/films',
});
export const jobPath = (id) => `/api/jobs/${encodeURIComponent(id)}`;

/** Which sentence an error gets (S.errors[kind]): decided by its code and status only. */
export function kindOf(err) {
  const code = err?.code;
  if (code === 'laptop_only' || code === 'local_only') return 'laptop';
  if (code === 'csrf' || code === 'bad_origin') return 'stale';
  if (code === 'offline' || code === 'timeout') return 'offline';
  if (code === 'not_found' || err?.status === 404) return 'missing';
  if (code === 'untrusted_snapshot') return 'untrusted';
  if (Number.isInteger(err?.status) && err.status >= 400 && err.status < 500) return 'refused';
  return 'other';
}

export const stampIso = (s) => `${s.slice(0, 10)}T${s.slice(11, 13)}:${s.slice(14, 16)}:${s.slice(17, 19)}.${s.slice(20, 23)}Z`;
const post = (path, body) => Object.freeze({ method: 'POST', path, ...(body === undefined ? {} : { body: Object.freeze(body) }) });
const roleName = (role) => S.cloud.roles[role];
const phaseWord = (phase) => S.jobs.phase[phase] ?? S.jobs.phase.unknown;

const triesOf = (row) => (row.tries.done !== null && row.tries.max !== null ? fill(S.jobs.triesText, { a: row.tries.done, b: row.tries.max }) : S.jobs.triesUnknown);
const backupWords = (row, tz) => Object.freeze({
  when: whenText(row.at, tz) || S.unknown, holds: row.databaseOnly ? S.backups.databaseOnly : S.backups.withRecordings, size: sizeText(row.size) ?? S.notReported,
});

const confirmed = (part, title, scope, effect, confirmLabel, extra = {}) => ({ part, title, scope, effect, confirmLabel, cancelLabel: S.cancel, danger: true, ...extra });

const risoReady = (data) => data.riso?.enabled === true && data.riso.engine?.scratchConfigured === true;

const MAKERS = new Map([
  ['job-run', (type) => {
    const name = RUN_NAMES.get(type);
    return RUNNABLE.includes(type) && name ? confirmed('run', fill(S.jobs.runTitleAsk, { name }), fill(S.jobs.runScope, { name }), S.jobs.runEffect, fill(S.jobs.runConfirm, { name }), { request: post(`/api/jobs/run/${type}`), danger: false, reread: ['jobs'] }) : null;
  }],
  ['job-retry', (id, data) => {
    const row = data.jobs?.rows.find((r) => r.id === id);
    return canRetry(row) ? confirmed('jobs', S.jobs.retryTitle, fill(S.jobs.retryScope, { type: jobName(row.type), phase: phaseWord(row.phase), tries: triesOf(row) }), S.jobs.retryEffect, S.jobs.retryConfirm, { request: post(`${jobPath(row.id)}/retry`), danger: false, reread: ['jobs'] }) : null;
  }],
  ['job-cancel', (id, data) => {
    const row = data.jobs?.rows.find((r) => r.id === id);
    return canCancel(row) ? confirmed('jobs', S.jobs.cancelTitle, fill(S.jobs.cancelScope, { type: jobName(row.type), phase: phaseWord(row.phase) }), S.jobs.cancelEffect, S.jobs.cancelConfirm, { request: post(`${jobPath(row.id)}/cancel`), cancelLabel: S.jobs.cancelKeep, reread: ['jobs'] }) : null;
  }],
  ['backup-now', () => confirmed('backups', S.backups.nowTitle, S.backups.nowScope, S.backups.nowEffect, S.backups.nowConfirm, { request: post('/api/ops/backup'), danger: false, reread: ['ops', 'jobs'] })],
  ['backup-verify', (name, data, { timeZone }) => {
    const row = data.backups?.rows.find((r) => r.name === name);
    return row ? confirmed('backups', S.backups.testTitle, fill(S.backups.testScope, backupWords(row, timeZone)), S.backups.testEffect, S.backups.testConfirm, { request: post('/api/ops/backup/verify', { name: row.name }), danger: false, reread: [] }) : null;
  }],
  ['backup-restore', (name, data, { timeZone }) => {
    const row = data.backups?.rows.find((r) => r.name === name);
    return row ? confirmed('backups', S.backups.restoreTitle, fill(S.backups.restoreScope, backupWords(row, timeZone)), S.backups.restoreEffect, S.backups.restoreConfirm, { request: post('/api/ops/restore', { name: row.name }), reread: [] }) : null;
  }],
  ['backup-delete', (name, data, { timeZone }) => {
    const row = data.backups?.rows.find((r) => r.name === name);
    if (!row) return null;
    const warn = !row.databaseOnly && !data.vault?.newest ? ` ${S.backups.deleteWarn}` : '';
    return confirmed('backups', S.backups.deleteTitle, fill(S.backups.deleteScope, backupWords(row, timeZone)), `${S.backups.deleteEffect}${warn}`, S.backups.deleteConfirm, { request: post('/api/ops/backup/delete', { name: row.name }), reread: ['ops'] });
  }],
  ['vault-verify', (stamp, data, { timeZone }) => (data.vault?.stamps.includes(stamp)
    ? confirmed('vault', S.vault.testTitle, fill(S.vault.testScope, { when: whenText(stampIso(stamp), timeZone) || S.unknown }), S.vault.testEffect, S.vault.testConfirm, { request: post('/api/ops/backup/vault/verify', { stamp }), danger: false, reread: [] }) : null)],
  ['vault-restore', (stamp, data, { timeZone }) => (data.vault?.stamps.includes(stamp)
    ? confirmed('vault', S.vault.restoreTitle, fill(S.vault.restoreScope, { when: whenText(stampIso(stamp), timeZone) || S.unknown }), S.vault.restoreEffect, S.vault.restoreConfirm, { request: post('/api/ops/backup/vault/restore', { stamp }), reread: [] }) : null)],
  // The second step: only after the app said the copy is not its own (untrusted_snapshot). Never offered on its own.
  ['vault-trust', (stamp, data, { timeZone, trustFor }) => (trustFor === stamp && data.vault?.stamps.includes(stamp)
    ? confirmed('vault', S.vault.trustTitle, fill(S.vault.trustScope, { when: whenText(stampIso(stamp), timeZone) || S.unknown }), S.vault.trustEffect, S.vault.trustConfirm, { request: post('/api/ops/backup/vault/restore', { stamp, trustUnknown: true }), reread: [] }) : null)],
  ['prune', () => confirmed('cleanup', S.cleanup.title, S.cleanup.scope, S.cleanup.effect, S.cleanup.confirm, { request: post('/api/jobs/run/ops.prune'), reread: ['jobs'] })],
  ['cloud-check', () => confirmed('cloud', S.cloud.checkTitle, S.cloud.checkScope, S.cloud.checkEffect, S.cloud.checkConfirm, { request: post('/api/cloud/accounts/check'), danger: false, reread: ['cloud'] })],
  ['cloud-conn', () => confirmed('cloud', S.cloud.connTitleAsk, S.cloud.connScope, S.cloud.connEffect, S.cloud.connConfirm, { request: post('/api/cloud/check', {}), danger: false, reread: [] })],
  ['cloud-roles', (picks, data) => {
    const slots = new Set((data.cloud?.accounts ?? []).map((a) => a.slot));
    const roles = isObject(picks) ? ROLE_KEYS.map((role) => [role, /^[123]$/.test(String(picks[role])) ? Number(picks[role]) : null]) : [];
    if (roles.length !== ROLE_KEYS.length || roles.some(([, slot]) => slot === null || !SLOT_SET.has(slot) || !slots.has(slot))) return null;
    const list = roles.map(([role, slot]) => `${roleName(role)}: ${fill(S.cloud.account, { n: slot })}`).join(', ');
    return confirmed('cloud', S.cloud.rolesTitle, fill(S.cloud.rolesScope, { list }), S.cloud.rolesEffect, S.cloud.rolesConfirm, { request: Object.freeze({ method: 'PUT', path: '/api/settings', body: Object.freeze({ cloud: Object.freeze({ accounts: Object.freeze(Object.fromEntries(roles)) }) }) }), danger: false, reread: ['cloud'], picked: Object.freeze(Object.fromEntries(roles)) });
  }],
  // The Riso engine pack: only while the saved Riso switch is exactly on and the app says its Riso folder is set up. Neither makes a video; Update only makes a pack.
  ['riso-update', (_target, data) => (risoReady(data)
    ? confirmed('riso', S.riso.updateTitle, S.riso.updateScope, S.riso.updateEffect, S.riso.updateConfirm, { request: post('/api/riso/engine/update'), danger: false, reread: ['riso'] }) : null)],
  // Old voice takes: only the sound files of runs that no reel uses; the app checks each one again before it deletes.
  ['riso-free-takes', (_target, data) => {
    const takes = data.riso?.enabled === true ? data.riso.takes : null;
    return takes?.count
      ? confirmed('takes', S.riso.takesTitle, fill(S.riso.takesScope, { n: takes.count, mb: takes.mb }), S.riso.takesEffect, S.riso.takesConfirm, { request: post('/api/riso/takes/free', { runIds: takes.runIds }), danger: true, reread: ['riso'] }) : null;
  }],
  ['riso-activate', (typed, data) => {
    const sha = typedPackOf(typed);
    return risoReady(data) && sha
      ? confirmed('riso', S.riso.activateTitle, fill(S.riso.activateScope, { sha }), S.riso.activateEffect, S.riso.activateConfirm, { request: post('/api/riso/engine/activate', { sha }), danger: false, reread: ['riso'], sha }) : null;
  }],
]);

const PART_OF_KIND = new Map([['job-run', 'run'], ['job-retry', 'jobs'], ['job-cancel', 'jobs'], ['backup-now', 'backups'], ['backup-verify', 'backups'], ['backup-restore', 'backups'], ['backup-delete', 'backups'],
  ['vault-verify', 'vault'], ['vault-restore', 'vault'], ['vault-trust', 'vault'], ['prune', 'cleanup'], ['cloud-check', 'cloud'], ['cloud-conn', 'cloud'], ['cloud-roles', 'cloud'], ['riso-update', 'riso'], ['riso-activate', 'riso'], ['riso-free-takes', 'takes']]);
/** The card an action belongs to, or null for a name that is not an action. */
export const partOfKind = (kind) => (typeof kind === 'string' ? PART_OF_KIND.get(kind) ?? MORE.get(kind)?.part ?? null : null);

/** The kinds of action the older screen had too (with MORE: every name that makes a plan). */
export const ACTION_KINDS = Object.freeze([...MAKERS.keys()]);

/** What this page can do beyond the older screen's actions, each with its card and its maker. */
const MORE = new Map([
  ['films-delete', { part: 'cleanup', make: (target, data) => filmsPlan(target, data.films) }],
  ['job-stop', { part: 'jobs', make: (id, data) => stopPlan(data.jobs?.rows.find((r) => r.id === id)) }], // the run itself, not only the job that follows it
  ['scripts-write', { part: 'scripts', make: (_target, data) => scriptsPlan(data) }],
  ['week-make', { part: 'week', make: (_target, data) => weekPlan(data) }],
  ['links-read', { part: 'links', make: (text) => linksPlan(text) }],
]);

/**
 * The plan of one action, or null when it does not fit the state the app last reported (an unknown kind, a job or backup that is not on the list, a job
 * in a phase the action does not suit). `data` = the readings so far ({ jobs, backups, vault, cloud }); `opts` = { phone, timeZone, trustFor }.
 * A phone's plan is never allowed and carries no request, so nothing can be sent from it.
 */
export function planOf(kind, target, data = {}, opts = {}) {
  const make = typeof kind === 'string' ? MAKERS.get(kind) ?? MORE.get(kind)?.make : null;
  const base = make ? make(target, data ?? {}, opts ?? {}) : null;
  if (!base) return null;
  const allowed = !opts?.phone || base.phoneToo === true;
  return Object.freeze({ ...base, kind, target, allowed, reason: allowed ? null : S.laptopOnly, request: allowed ? base.request : null });
}

/** How a backup that was started ended, in words: from the job read back (never from the press). */
export function backupSummary(result) {
  const r = isObject(result) ? result : {};
  const size = sizeText(r.size);
  const base = size ? fill(r.databaseOnly === true ? S.backups.said.writtenDb : S.backups.said.written, { size }) : S.backups.said.writtenNoSize;
  const v = isObject(r.vault) ? r.vault : null;
  const copied = v && countOf(v.newUploads) !== null && countOf(v.uploads) !== null ? plural(v.newUploads, S.backups.said.vaultNew, { total: v.uploads }) : '';
  const failed = typeof r.vaultError === 'string' && r.vaultError ? S.backups.said.vaultFailed : '';
  return [base, plainLine(r.note), copied, failed].filter(Boolean).join(' ');
}

const PRUNED = new Map(Object.entries(S.cleanup.parts));

/** What a finished clean-up removed: only the counts of the kinds on the list, and only when more than none, plus the space freed when the app reports it. */
export function pruneSummary(result) {
  const r = isObject(result) ? result : {};
  const parts = [...PRUNED].map(([key, name]) => [name, countOf(r[key])]).filter(([, n]) => n !== null && n > 0).map(([name, n]) => `${name}: ${n}`);
  const mb = countOf(r.freedMB);
  const freed = mb ? ` ${fill(S.cleanup.freed, { mb })}` : '';
  if (!parts.length) return mb ? fill(S.cleanup.freed, { mb }) : S.cleanup.nothing;
  return `${fill(S.cleanup.removed, { parts: parts.join(', ') })}${freed}`;
}

/** The answer of a test run of a backup or a copy in the backup folder: { tone, text }. Only an answer that says ok is a pass. */
export function testOutcome(answer, words, countKey) {
  if (answer?.ok === true) {
    const videos = countOf(answer.contentItems);
    const files = countOf(answer[countKey]);
    return Object.freeze({ tone: 'ok', text: videos !== null && files !== null ? fill(words.testOk, { videos, files }) : words.testOkNoCount });
  }
  if (answer?.ok === false) return Object.freeze({ tone: 'error', text: `${words.testFailed} ${plainProblem(answer.problem)}`.trim() });
  return Object.freeze({ tone: 'info', text: words.testUnknown });
}

/** The answer of a restore that was prepared: { tone, text }. Only an answer that names what it staged says "ready". */
export function stagedOutcome(answer, words) {
  return typeof answer?.staged === 'string' && answer.staged ? Object.freeze({ tone: 'ok', text: words.staged }) : Object.freeze({ tone: 'info', text: words.stagedUnknown });
}

/** After a new pack was made: its name comes from the app's answer; "same as the active one" only when the pack the app reports as active has that very name. */
export function risoMadeOutcome(answer, engine) {
  const sha = packOf(answer?.sha12);
  if (!sha) return Object.freeze({ tone: 'info', text: S.riso.said.updatedUnknown });
  return Object.freeze({ tone: 'ok', text: fill(engine?.activeSha === sha ? S.riso.said.updatedSame : S.riso.said.updated, { sha }) });
}

/** After an activate: "now active" only when the app, asked again, reports that very pack as active. */
export function risoActivatedOutcome(sha, engine) {
  return engine?.activeSha === sha ? Object.freeze({ tone: 'ok', text: fill(S.riso.said.activated, { sha }) }) : Object.freeze({ tone: 'info', text: S.riso.said.notActive });
}

/** The sentence for a change that has no plan: the pack name that was typed wrongly gets its own help, everything else "cannot be done now". */
export const missWords = (kind, target) => (kind === 'riso-activate' && !typedPackOf(target) ? S.riso.badSha : S.said.notNow);

const lower = (phase) => phaseWord(phase).toLowerCase();

/**
 * What the job of a backup or a clean-up that was started here reads as now, from the job read back: { tone, text }. A job that is not done says its phase
 * and nothing more; the written size or the removed counts come only from a job that succeeded.
 */
export function followWords(part, follow) {
  if (!follow) return null;
  const clean = part === 'cleanup';
  const W = clean ? S.cleanup : S.backups;
  if (follow.phase === 'succeeded') return Object.freeze({ tone: 'ok', text: clean ? pruneSummary(follow.result) : backupSummary(follow.result) });
  if (follow.phase === 'failed') return Object.freeze({ tone: 'error', text: `${clean ? S.cleanup.failed : S.backups.lastFailed} ${follow.problem ?? ''}`.trim() });
  return Object.freeze({ tone: 'info', text: fill(W.phaseLine, { phase: lower(follow.phase) }) });
}

export { lower as phaseLower };
