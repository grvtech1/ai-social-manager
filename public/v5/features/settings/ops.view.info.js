// App v5 (UI3 Settings slice C3): the cards that only show things as markup: Health, Costs, Data and logs, and the line about background work. Pure:
// state in, markup out (core/html.js escapes every value). A number the app did not report is shown as "not reported", never as zero; a state the app
// did not report is "not known", never "good". Nothing here carries a style attribute.
import { html } from '../../core/html.js';
import { operations as S } from '../../strings/en.operations.js';
import { fill, plural, whenText, usd } from './ops.text.model.js';
import { chip, rowView, listView, moreLine, unreadableLine, headView, lineView, stateLine, messageView, jobTitle } from './ops.view.parts.js';

const HEALTH_TONE = new Map([['green', 'ok'], ['amber', 'warn'], ['red', 'bad'], ['unknown', 'off']]);
const LEVEL_TONE = new Map([['error', 'bad'], ['warn', 'warn'], ['info', 'off']]);
const head = (part, state) => headView(part, { locked: state.busy !== null });
const sub = (text) => html`<p class="set-hint">${text}</p>`;
const notReported = (v) => v ?? S.notReported;

// ---------- Health ----------
function pulseRows(rows, label) {
  const H = S.health.head;
  if (!rows.length) return html`<p class="set-hint">${S.health.noJobs}</p>`;
  return listView(label, rows.map((t) => rowView({
    title: jobTitle(t.type), chip: t.total >= 5 && t.rate !== null && t.rate >= 30 ? chip('warn', S.health.watch) : '',
    fields: [[H.total, t.total], [H.done, t.done ?? S.unknown], [H.failed, t.failed ?? S.unknown], [H.rate, t.rate === null ? S.health.noRate : `${t.rate}%`]],
  })));
}

function pulseView(pulse) {
  if (!pulse) return html`<h4>${S.health.pulseTitle}</h4><p class="set-hint">${S.health.pulseUnknown}</p>`;
  const E = S.health.errorsHead;
  const errors = pulse.errors.length ? html`<h4>${S.health.errorsTitle}</h4>${listView(S.health.errorsTitle, pulse.errors.map((g) => rowView({ title: g.type ? jobTitle(g.type) : S.noName, fields: [[E.error, g.problem || S.health.noMessage], [E.times, g.count ?? S.unknown]] })))}` : '';
  return html`<h4>${S.health.pulseTitle}</h4><h5>${S.health.last24}</h5>${pulseRows(pulse.day, S.health.last24)}${errors}<h5>${S.health.last7}</h5>${pulseRows(pulse.week, S.health.last7)}`;
}

/** The Health card: the connection check and how jobs are going. */
export function healthView(state) {
  const src = state.src.health;
  if (src.status !== 'ready') return html`${head('health', state)}${sub(S.health.sub)}${stateLine('health', src)}`;
  const { doctor, pulse } = src.data;
  const c = doctor.counts;
  const line = doctor.rows.length ? fill(S.health.count, { good: c.good, check: c.check, problem: c.problem }) + (c.unknown ? ` ${S.health.unknownCount}` : '') : S.health.none;
  const D = S.health.doctorHead;
  const rows = doctor.rows.map((r) => rowView({ title: r.label, chip: chip(HEALTH_TONE.get(r.status), S.health.status[r.status]), fields: [[D.detail, r.detail || S.health.noDetail]] }));
  return html`${head('health', state)}${sub(S.health.sub)}${lineView('health', line)}${messageView(state.notes.health, 'health')}<h4>${S.health.doctorTitle}</h4>${rows.length ? listView(S.health.doctorTitle, rows) : ''}${unreadableLine(doctor.unreadable)}${pulseView(pulse)}`;
}

// ---------- Costs ----------
const stat = (id, label, value, note) => html`<div class="ops-stat"><p class="ops-stat-label" id="${id}">${label}</p><p class="ops-stat-value" aria-labelledby="${id}">${value}</p><p class="set-hint">${note}</p></div>`;
const limitText = (n) => (usd(n) === null ? S.costs.limitUnknown : fill(S.costs.limit, { n: usd(n) }));

/** The Costs card: what was spent, as the app reports it. */
export function costsView(state, { timeZone }) {
  const src = state.src.costs;
  if (src.status !== 'ready') return html`${head('costs', state)}${sub(S.costs.sub)}${stateLine('costs', src)}`;
  const c = src.data;
  const R = S.costs.recentHead;
  const line = fill(S.costs.line, { today: notReported(usd(c.today)), month: notReported(usd(c.month)) });
  const todayLabel = c.day ? fill(S.costs.today, { day: c.day }) : S.costs.todayNoDay;
  const stats = html`<div class="ops-stats">${stat('ops-cost-today', todayLabel, notReported(usd(c.today)), limitText(c.limits.daily))}${stat('ops-cost-month', S.costs.month, notReported(usd(c.month)), limitText(c.limits.monthly))}${stat('ops-cost-job', S.costs.perJob, notReported(usd(c.limits.perJob)), S.costs.perJobSub)}</div>`;
  const recent = c.recent.length ? html`<h4>${S.costs.recentTitle}</h4>${listView(S.costs.recentTitle, c.recent.map((r) => rowView({
    title: `${r.provider || S.noName} · ${r.operation || S.noName}`,
    fields: [[R.when, whenText(r.at, timeZone) || S.unknown], [R.estimate, notReported(usd(r.estimate))], [R.actual, `${usd(r.actual) ?? S.costs.noActual}${r.cached ? ` ${S.costs.cached}` : ''}`]],
  })))}` : html`<p class="set-hint">${S.costs.noCalls}</p>`;
  return html`${head('costs', state)}${sub(S.costs.sub)}${lineView('costs', line)}${stats}<p class="set-hint"><a href="#/settings/ai">${S.costs.change}</a></p>${recent}`;
}

// ---------- Data and logs ----------
function flowRow(f) {
  const D = S.data;
  const where = f.hosts.length ? f.hosts.join(', ') : D.thisPc;
  const tone = f.active === null ? 'off' : f.active ? 'ok' : 'off';
  return rowView({ title: f.name, chip: chip(tone, f.active === null ? D.activeUnknown : f.active ? D.active : D.off), fields: [[D.flowsHead.where, where], [D.flowsHead.sends, f.sends || S.unknown], [D.flowsHead.cost, f.cost || S.unknown]] });
}

/** The Data and logs card: where the data goes and the newest log lines of today. */
export function dataView(state, { timeZone }) {
  const src = state.src.data;
  if (src.status !== 'ready') return html`${head('data', state)}${sub(S.data.sub)}${stateLine('data', src)}`;
  const { flows, logs } = src.data;
  const L = S.data.logsHead;
  const line = fill(S.data.line, { flows: flows ? flows.rows.length : S.unknown, logs: logs ? logs.total : S.unknown });
  const flowBody = !flows ? html`<p class="set-hint">${S.readFailed}</p>` : flows.rows.length ? listView(S.data.flowsTitle, flows.rows.map(flowRow)) : html`<p class="set-hint">${S.data.noFlows}</p>`;
  const logBody = !logs ? html`<p class="set-hint">${S.readFailed}</p>` : logs.rows.length
    ? html`${listView(S.data.logsTitle, logs.rows.map((l) => rowView({ title: whenText(l.at, timeZone) || S.unknown, chip: chip(LEVEL_TONE.get(l.level), S.data.level[l.level]), fields: [[L.message, l.text || S.noName]] })))}${moreLine(logs.rows.length, logs.total)}${unreadableLine(logs.unreadable)}`
    : html`<p class="set-hint">${S.data.noLogs}</p>`;
  return html`${head('data', state)}${sub(S.data.sub)}${lineView('data', line)}${flows?.note ? sub(flows.note) : ''}<h4>${S.data.flowsTitle}</h4>${flowBody}<h4>${S.data.logsTitle}</h4><p class="set-hint">${S.data.logsSub}</p>${logBody}`;
}

// ---------- Background work and safety ----------
/** The line about background work: the last check for scheduled work and the times this PC slept. Stopping and pausing live in Safety. */
export function systemView(state, { timeZone }) {
  const src = state.src.ops;
  const W = S.system;
  if (src.status !== 'ready') return html`${head('system', state)}${sub(W.about)}${stateLine('system', src)}`;
  const { tickAt, asleep, tickKnown } = src.data.system;
  const last = tickAt ? fill(W.lastTick, { when: whenText(tickAt, timeZone) || S.unknown }) : tickKnown ? W.neverTick : W.tickUnknown;
  const slept = asleep ? plural(asleep, W.asleep) : '';
  return html`${head('system', state)}${sub(W.about)}${lineView('system', last)}${slept ? sub(slept) : ''}<p class="set-hint"><a href="#/settings/safety">${W.link}</a></p>${messageView(state.notes.system, 'system')}`;
}
