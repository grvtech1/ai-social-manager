// App v5 (UI3 Settings slice C3): the Cloud accounts card as markup. Pure: state in, markup out (core/html.js escapes every value, so a Kaggle user name
// is only text). It shows each of the three Kaggle accounts (whose it is, what it does, how much of the week is used), which account does which job, the
// connection check and the recent cloud batches. Check accounts, Check connection and Save accounts contact Kaggle or change a setting: they are changes,
// they are not drawn on a phone, and each one asks first. A token is never shown. Nothing here carries a style attribute.
import { html } from '../../core/html.js';
import { operations as S } from '../../strings/en.operations.js';
import { ROLE_KEYS } from './ops.read.model.js';
import { fill, whenText } from './ops.text.model.js';
import { button, chip, rowView, listView, unreadableLine, headView, lineView, stateLine, messageView, confirmView, laptopLine } from './ops.view.parts.js';

const sub = (text) => html`<p class="set-hint">${text}</p>`;
const hoursOf = (cloud, a) => (a.hours === null ? S.cloud.usedUnknown : cloud.budgetHours === null ? `${a.hours.toFixed(1)}` : fill(S.cloud.used, { used: a.hours.toFixed(1), total: cloud.budgetHours.toFixed(1) }));
const doesText = (a) => (a.does.length ? a.does.map((r) => S.cloud.roles[r]).join(', ') : S.cloud.nothing);

function accountRow(cloud, a) {
  const sign = a.nearly ? chip('warn', S.cloud.nearly) : a.configured ? chip('ok', S.cloud.ok) : chip('off', S.cloud.noToken);
  const user = a.configured ? a.owner ?? S.cloud.tokenSaved : S.cloud.noToken;
  const H = S.cloud.head;
  return rowView({ title: fill(S.cloud.account, { n: a.slot }), chip: sign, fields: [[H.user, user], [H.does, doesText(a)], [H.week, hoursOf(cloud, a)]] });
}

function optionText(a) {
  return `${fill(S.cloud.account, { n: a.slot })}${a.owner ? ` (${a.owner})` : a.configured ? '' : ` (${S.cloud.noToken.toLowerCase()})`}`;
}

/** Which account does which job: a picker for each (laptop), or the words (phone). */
function rolesBlock(cloud, { phone, locked, picks }) {
  const rows = ROLE_KEYS.map((role) => {
    const now = picks?.[role] ?? cloud.chosen[role];
    if (phone) return html`<li><span class="set-label">${S.cloud.roles[role]}</span> <span>${now ? fill(S.cloud.account, { n: now }) : S.unknown}</span></li>`;
    const options = cloud.accounts.map((a) => html`<option value="${a.slot}"${Number(now) === a.slot ? html` selected` : ''}>${optionText(a)}</option>`);
    return html`<li class="ops-pick"><label class="set-label" for="ops-role-${role}">${fill(S.cloud.pickLabel, { role: S.cloud.roles[role] })}</label><select class="set-in" id="ops-role-${role}" data-fid="pick:role:${role}" data-ops-pick="role" data-role="${role}">${options}</select></li>`;
  });
  const save = phone ? laptopLine() : html`<div class="ops-act">${button({ act: 'act', kind: 'cloud-roles', fid: 'cloud-roles', part: 'cloud', label: S.cloud.save, primary: true, locked })}</div>`;
  return html`<h4>${S.cloud.pickTitle}</h4><ul class="ops-picks">${rows}</ul>${save}`;
}

function batchRows(batches, timeZone) {
  const H = S.cloud.batchesHead;
  if (!batches) return html`<p class="set-hint">${S.cloud.batchesUnknown}</p>`;
  if (!batches.rows.length) return html`<p class="set-hint">${S.cloud.batchesNone}</p>`;
  return listView(S.cloud.batchesTitle, batches.rows.map((b) => {
    const note = b.problem || (b.imported === null ? '' : fill(S.cloud.imported, { n: b.imported }));
    const onPc = b.onPc ? fill(S.cloud.onPc, { n: b.onPc }) : '';
    return rowView({
      title: whenText(b.at, timeZone) || S.unknown, chip: chip(b.status === 'done' ? 'ok' : b.status === 'failed' ? 'bad' : 'off', b.status),
      fields: [[H.videos, b.videos ?? S.unknown], [H.size, b.megabytes === null ? S.notReported : `${b.megabytes} MB`], [H.notes, [note, onPc].filter(Boolean).join(' · ') || S.none]],
    });
  }));
}

/** The whole Cloud accounts card (inside its section). */
export function cloudView(state, { phone, timeZone, picks }) {
  const src = state.src.cloud;
  const head = headView('cloud', { locked: state.busy !== null, busy: src.reading });
  if (src.status !== 'ready') return html`${head}${sub(S.cloud.sub)}${stateLine('cloud', src)}${messageView(state.notes.cloud, 'cloud')}`;
  const { cloud, batches } = src.data;
  const locked = state.busy !== null || src.reading;
  const cloudWord = cloud.cloudOn === null ? S.cloud.cloudUnknown : cloud.cloudOn ? S.cloud.cloudOn : S.cloud.cloudOff;
  const line = fill(S.cloud.line, { n: cloud.accounts.filter((a) => a.configured).length, cloud: cloudWord });
  const actions = phone ? laptopLine() : html`<div class="ops-act">${button({ act: 'act', kind: 'cloud-check', fid: 'cloud-check', part: 'cloud', label: S.cloud.check, aria: S.cloud.checkAria, locked })}${button({ act: 'act', kind: 'cloud-conn', fid: 'cloud-conn', part: 'cloud', label: S.cloud.conn, locked })}</div>`;
  const conn = state.conn ? html`<p class="ops-line" role="status">${state.conn}</p>` : '';
  const accounts = cloud.accounts.length ? listView(S.parts.cloud, cloud.accounts.map((a) => accountRow(cloud, a))) : '';
  return html`${head}${sub(S.cloud.sub)}${lineView('cloud', line)}${accounts}${rolesBlock(cloud, { phone, locked, picks: picks.cloud })}${actions}${conn}${messageView(state.notes.cloud, 'cloud')}${confirmView(state.confirm?.part === 'cloud' ? state.confirm : null)}<h4>${S.cloud.connTitle}</h4><p class="set-hint">${S.cloud.connSub}</p><h5>${S.cloud.batchesTitle}</h5>${batchRows(batches, timeZone)}${batches ? unreadableLine(batches.unreadable) : ''}`;
}
