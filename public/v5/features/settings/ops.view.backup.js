// App v5 (UI3 Settings slice C3): the Backups, Backup folder and Clean-up cards as markup. Pure: state in, markup out (core/html.js escapes every value).
// A backup is named by its date, size and what it holds (its file name is never drawn); a copy in the backup folder by its date. Test, Restore, Delete,
// Back up now and the clean-up are changes: they are not drawn on a phone (the first line of the page says so). Restore, Delete and the
// clean-up are the hard ones to undo: each opens a confirm that says what it touches and what happens, with focus on Cancel. Nothing here carries a style attribute.
import { html } from '../../core/html.js';
import { operations as S } from '../../strings/en.operations.js';
import { stampIso, followWords } from './ops.model.js';
import { lastRun } from './ops.board.model.js';
import { fieldHref } from './settings.model.js';
import { fill, whenText, sizeText } from './ops.text.model.js';
import { button, chip, rowView, listView, unreadableLine, lineView, stateLine, partRow, saidOf } from './ops.view.parts.js';
import { filmsView } from './ops.films.view.js';

const sub = (text) => html`<p class="set-hint">${text}</p>`;
const sayLine = (words) => (words ? html`<p class="ops-msg" role="${words.tone === 'error' ? 'alert' : 'status'}" data-tone="${words.tone}" data-kind="follow">${words.text}</p>` : '');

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
  if (last.ok && last.note) return html`<p class="ops-msg" role="status" data-tone="info" data-kind="last-backup">${last.note} ${S.backups.makeRoom}</p>`;
  const text = last.ok ? fill(S.backups.lastOk, { when: whenText(last.at, timeZone) || S.unknown }) : `${S.backups.lastFailed} ${last.problem}`.trim();
  return html`<p class="ops-msg" role="${last.ok ? 'status' : 'alert'}" data-tone="${last.ok ? 'ok' : 'error'}" data-kind="last-backup">${text}</p>`;
}

/** Save a backup: one press, and in the details each backup on this laptop with Test restore, Restore and Delete. */
export function backupsView(state, ctx) {
  const { phone, timeZone } = ctx;
  const src = state.src.ops;
  const base = { does: S.backups.does, said: saidOf(state, 'backups'), ctx };
  if (src.status !== 'ready') return partRow('backups', { ...base, line: stateLine('backups', src) });
  const list = src.data.backups;
  const locked = state.busy !== null || src.reading;
  const action = phone ? '' : button({ act: 'act', kind: 'backup-now', fid: 'backup-now', part: 'backups', label: S.backups.now, small: false, locked });
  const rows = list?.rows.length ? listView(S.backups.listLabel, list.rows.map((b) => backupRow(b, { phone, locked }, timeZone))) : '';
  const follow = state.follow.backups;
  return partRow('backups', {
    ...base, action,
    line: html`${lineView('backups', backupLine(list, timeZone))}${follow || (list?.last?.ok && !list.last.note && list.rows.length) ? '' : lastLine(list?.last, timeZone)}`, // the one he just started says how it went itself, and one that went well is the newest in the line above
    said: html`${sayLine(followWords('backups', follow))}${base.said}`,
    body: html`${rows}${list ? unreadableLine(list.unreadable) : ''}${rows && !phone ? sub(S.backups.help) : ''}${sub(S.backups.sub)}`,
  });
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
  if (phone) return '';
  const chosen = v.stamps.includes(pick) ? pick : v.stamps[0];
  const options = v.stamps.map((s) => html`<option value="${s}"${s === chosen ? html` selected` : ''}>${whenText(stampIso(s), timeZone) || S.unknown}</option>`);
  return html`<div class="ops-act"><div class="ops-pick"><label class="set-label" for="ops-vault-stamp">${S.vault.pick}</label><select class="set-in" id="ops-vault-stamp" data-ops-pick="vault" data-fid="pick:vault">${options}</select></div>${button({ act: 'act', kind: 'vault-verify', key: chosen, fid: 'vault-verify', part: 'vault', label: S.vault.test, aria: S.vault.testAria, locked })}${button({ act: 'act', kind: 'vault-restore', key: chosen, fid: 'vault-restore', part: 'vault', label: S.vault.restore, aria: S.vault.restoreAria, locked })}</div>`;
}

/** The copy away from this laptop: how it stands, and in the details Test copy and Restore from the folder. */
export function vaultView(state, ctx) {
  const { phone, timeZone, picks } = ctx;
  const src = state.src.ops;
  const base = { does: S.vault.sub, said: saidOf(state, 'vault'), ctx };
  if (src.status !== 'ready') return partRow('vault', { ...base, line: stateLine('vault', src) });
  const v = src.data.vault;
  const warn = v?.configured && v.reachable ? [v.lastFailed ? S.vault.lastFailed : v.count && v.stale ? S.vault.stale : '', v.foreign ? S.vault.foreign : ''].filter(Boolean).map((t) => html`<p class="ops-msg" role="alert" data-tone="info" data-kind="vault-note">${t}</p>`) : '';
  const problem = v?.configured && !v.reachable && v.problem ? sub(v.problem) : '';
  const set = v && !v.configured && !phone ? html`<p><a href="${fieldHref('backup.copyToDir')}">${S.vault.set}</a></p>` : '';
  const body = vaultControls(v?.configured && v.reachable ? v : null, { phone, locked: state.busy !== null || src.reading, pick: picks.vault }, timeZone);
  return partRow('vault', { ...base, line: html`${lineView('vault', vaultLine(v, timeZone))}${problem}${set}${warn}`, body });
}

// ---------- Clean-up ----------
/** Old files: the one button, and how the clean-up it started went (read back, never assumed); without one, when the last clean-up was. */
export function cleanupView(state, ctx) {
  const { phone, timeZone } = ctx;
  const jobs = state.src.jobs;
  const locked = state.busy !== null || jobs.reading || jobs.status === 'idle'; // not before the first reading
  const line = jobs.status === 'ready' ? lineView('cleanup', lastRun('ops.prune', jobs.data.rows, timeZone)) : stateLine('cleanup', jobs);
  const action = phone ? '' : button({ act: 'act', kind: 'prune', fid: 'prune', part: 'cleanup', label: S.cleanup.button, small: false, locked });
  const mine = { ...state, confirm: state.confirm?.kind === 'films-delete' ? null : state.confirm, notes: state.notes.cleanup?.place === 'films' ? {} : state.notes }; // the films say their own
  const row = partRow('cleanup', { does: S.cleanup.does, line, action, said: html`${sayLine(followWords('cleanup', state.follow.cleanup))}${saidOf(mine, 'cleanup')}`, body: sub(S.cleanup.sub), ctx });
  return html`${row}${filmsView(state, ctx)}`;
}
