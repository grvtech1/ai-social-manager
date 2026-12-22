// App v5 (UI3 Settings slice C3): the Backups, Backup folder and Clean-up cards as markup. Pure: state in, markup out (core/html.js escapes every value).
// A backup is named by its date, size and what it holds (its file name is never drawn); a copy in the backup folder by its date. Test, Restore, Delete,
// Back up now and the clean-up are changes: they are not drawn on a phone (the card says "Do this on the laptop" instead). Restore, Delete and the
// clean-up are the hard ones to undo: each opens a confirm that says what it touches and what happens, with focus on Cancel. Nothing here carries a style attribute.
import { html } from '../../core/html.js';
import { operations as S } from '../../strings/en.operations.js';
import { stampIso, followWords, phaseLower } from './ops.model.js';
import { fill, whenText, sizeText } from './ops.text.model.js';
import { button, chip, rowView, listView, unreadableLine, headView, lineView, stateLine, messageView, confirmView, laptopLine } from './ops.view.parts.js';

const head = (part, state) => headView(part, { locked: state.busy !== null, busy: state.src.ops.reading });
const sub = (text) => html`<p class="set-hint">${text}</p>`;
const sayLine = (words) => (words ? html`<p class="ops-msg" role="${words.tone === 'error' ? 'alert' : 'status'}" data-tone="${words.tone}" data-kind="follow">${words.text}</p>` : '');
const confirmOf = (state, part) => (state.confirm?.part === part ? confirmView(state.confirm) : '');

// ---------- Backups on this PC ----------
function backupRow(b, { phone, locked }, timeZone) {
  const when = whenText(b.at, timeZone) || S.unknown;
  const act = (kind, label, aria) => button({ act: 'act', kind, key: b.name, fid: `${kind}:${b.name}`, part: 'backups', label, aria: fill(aria, { when }), locked });
  const actions = phone ? '' : [act('backup-verify', S.backups.test, S.backups.testAria), act('backup-restore', S.backups.restore, S.backups.restoreAria), act('backup-delete', S.backups.delete, S.backups.deleteAria)];
  return rowView({ title: when, chip: chip('off', b.databaseOnly ? S.backups.databaseOnly : S.backups.withRecordings), fields: [[S.backups.sizeLabel, sizeText(b.size) ?? S.notReported]], actions });
}

function backupLine(list, timeZone) {
  if (!list) return S.backups.unknown;
  if (!list.rows.length) return S.backups.none;
  const when = whenText(list.rows[0].at, timeZone) || S.unknown;
  return fill(list.rows.length === 1 ? S.backups.newestOne : S.backups.newest, { when, n: list.rows.length });
}

function lastLine(last, timeZone) {
  if (!last) return '';
  const text = last.ok ? fill(S.backups.lastOk, { when: whenText(last.at, timeZone) || S.unknown }) : `${S.backups.lastFailed} ${last.problem}`.trim();
  return html`<p class="ops-msg" role="${last.ok ? 'status' : 'alert'}" data-tone="${last.ok ? 'ok' : 'error'}" data-kind="last-backup">${text}</p>`;
}

/** The Backups card: back up now, and each backup on this PC with Test restore, Restore and Delete. */
export function backupsView(state, { phone, timeZone }) {
  const src = state.src.ops;
  if (src.status !== 'ready') return html`${head('backups', state)}${sub(S.backups.sub)}${stateLine('backups', src)}${messageView(state.notes.backups, 'backups')}`;
  const list = src.data.backups;
  const ctx = { phone, locked: state.busy !== null || src.reading };
  const now = phone ? laptopLine() : html`<div class="ops-act">${button({ act: 'act', kind: 'backup-now', fid: 'backup-now', part: 'backups', label: S.backups.now, primary: true, locked: ctx.locked })}</div>`;
  const rows = list?.rows.length ? listView(S.backups.listLabel, list.rows.map((b) => backupRow(b, ctx, timeZone))) : '';
  return html`${head('backups', state)}${sub(S.backups.sub)}${lineView('backups', backupLine(list, timeZone))}${lastLine(list?.last, timeZone)}${now}${sayLine(followWords('backups', state.follow.backups))}${messageView(state.notes.backups, 'backups')}${confirmOf(state, 'backups')}${rows}${list ? unreadableLine(list.unreadable) : ''}<p class="set-hint">${S.backups.help}</p>`;
}

// ---------- Backup folder ----------
function vaultLine(v, timeZone) {
  if (!v) return S.vault.unknown;
  if (!v.configured) return S.vault.off;
  if (!v.reachable) return S.vault.lost;
  const n = v.newest;
  if (n) return fill(S.vault.newest, { when: whenText(n.at, timeZone) || S.unknown, files: n.files ?? S.unknown, size: sizeText(n.bytes) ?? S.notReported, count: v.count ?? S.unknown });
  return v.count ? S.vault.noneReadable : S.vault.none;
}

function vaultControls(v, { phone, locked, pick }, timeZone) {
  if (!v?.stamps.length) return '';
  if (phone) return laptopLine();
  const chosen = v.stamps.includes(pick) ? pick : v.stamps[0];
  const options = v.stamps.map((s) => html`<option value="${s}"${s === chosen ? html` selected` : ''}>${whenText(stampIso(s), timeZone) || S.unknown}</option>`);
  return html`<div class="ops-act"><div class="ops-pick"><label class="set-label" for="ops-vault-stamp">${S.vault.pick}</label><select class="set-in" id="ops-vault-stamp" data-ops-pick="vault" data-fid="pick:vault">${options}</select></div>${button({ act: 'act', kind: 'vault-verify', key: chosen, fid: 'vault-verify', part: 'vault', label: S.vault.test, aria: S.vault.testAria, locked })}${button({ act: 'act', kind: 'vault-restore', key: chosen, fid: 'vault-restore', part: 'vault', label: S.vault.restore, aria: S.vault.restoreAria, locked })}</div>`;
}

/** The Backup folder card: the copy away from this PC, with Test copy and Restore from the folder. */
export function vaultView(state, { phone, timeZone, picks }) {
  const src = state.src.ops;
  if (src.status !== 'ready') return html`${head('vault', state)}${sub(S.vault.sub)}${stateLine('vault', src)}${messageView(state.notes.vault, 'vault')}`;
  const v = src.data.vault;
  const warn = v?.configured && v.reachable ? [v.lastFailed ? S.vault.lastFailed : v.count && v.stale ? S.vault.stale : '', v.foreign ? S.vault.foreign : ''].filter(Boolean).map((t) => html`<p class="ops-msg" role="alert" data-tone="info" data-kind="vault-note">${t}</p>`) : '';
  const problem = v?.configured && !v.reachable && v.problem ? sub(v.problem) : '';
  const controls = vaultControls(v?.configured && v.reachable ? v : null, { phone, locked: state.busy !== null || src.reading, pick: picks.vault }, timeZone);
  return html`${head('vault', state)}${sub(S.vault.sub)}${lineView('vault', vaultLine(v, timeZone))}${problem}${warn}${controls}${messageView(state.notes.vault, 'vault')}${confirmOf(state, 'vault')}`;
}

// ---------- Clean-up ----------
/** The last clean-up job on the jobs list (the app also does this by itself every day), in words: its phase and when it last changed. */
function lastCleanup(rows, timeZone) {
  const last = [...(rows ?? [])].filter((r) => r.type === 'ops.prune').sort((a, b) => String(b.changed).localeCompare(String(a.changed)))[0];
  if (!last) return S.cleanup.none;
  const when = whenText(last.changed, timeZone);
  return fill(S.cleanup.lastJob, { phase: phaseLower(last.phase), when: when ? `, ${when}` : '' });
}

/** The Clean-up card: the one button, and the phase of the job it started (read back, never assumed); without one, the last clean-up job on the list. */
export function cleanupView(state, { phone, timeZone }) {
  const follow = state.follow.cleanup;
  const jobs = state.src.jobs;
  const locked = state.busy !== null || jobs.reading || jobs.status === 'idle'; // not before the first reading
  const head = headView('cleanup', { locked: state.busy !== null, busy: jobs.reading });
  const line = follow ? lineView('cleanup', followWords('cleanup', follow).text)
    : jobs.status === 'ready' ? lineView('cleanup', lastCleanup(jobs.data.rows, timeZone)) : stateLine('cleanup', jobs);
  const action = phone ? laptopLine() : html`<div class="ops-act">${button({ act: 'act', kind: 'prune', fid: 'prune', part: 'cleanup', label: S.cleanup.button, locked })}</div>`;
  return html`${head}${sub(S.cleanup.sub)}${line}${action}${messageView(state.notes.cleanup, 'cleanup')}${confirmOf(state, 'cleanup')}`;
}
