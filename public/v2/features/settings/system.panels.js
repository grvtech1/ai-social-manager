// R4-V2 P7-S1: System panels that only show things (Jobs, Health, Costs and Kaggle, Data and logs). Each gives a markup function for its data and
// the actions it needs. Tables are real tables with a caption; a status is an icon AND a word. Long lists show the newest rows and say how many are hidden.
import { html } from '../../core/dom.js';
import { button, fmt, attr } from '../../ui/button.js';
import { createDialog, dialogButton } from '../../ui/pp-dialog.js';
import { STRINGS } from '../../strings/en.js';
import { kaggleRows, failPercent, whenText } from './system.model.js';
import { runJob, jobAction, loadJobLog, checkKaggleAccounts, checkKaggleConnection, saveKaggleRoles, saveSeries } from './system.api.js';
import { card, fold, chip, done, uid, explained } from './settings-a.parts.js';
import { plainInfo } from './settings-a.plain.js';
import { risoEngineHtml, risoEngineActions, loadRisoEngine } from './riso-engine.panel.js';

const T = STRINGS.settingsA;
const S = T.system;
const MAX_ROWS = 50;
const JOB_TONE = Object.freeze({ succeeded: 'ok', running: 'ok', failed: 'bad', queued: 'off', paused: 'off', cancelled: 'off' });
const DOCTOR_TONE = Object.freeze({ green: 'ok', amber: 'warn', red: 'bad' });
const RUNNABLE = Object.freeze(['research.run', 'planning.autodraft', 'report.weekly', 'ops.backup', 'accounts.refresh', 'experiments.analyze']);
const money = (n) => `$${Number(n || 0).toFixed(2)}`;
const short = (text, n = 140) => (String(text ?? '').length > n ? `${String(text).slice(0, n)}…` : String(text ?? ''));
const why = (readOnly) => (readOnly ? T.readOnly.short : undefined);
const table = (caption, head, rows) => html`<div class="pp-set-tablewrap"><table class="pp-set-table"><caption class="u-sr-only">${caption}</caption><thead><tr>${head.map((h) => html`<th scope="col">${h}</th>`)}</tr></thead><tbody>${rows}</tbody></table></div>`;
const more = (shown, total) => (total > shown ? html`<p class="pp-set-meta">${fmt(S.hidden, { shown, total })}</p>` : '');

// ---------- Jobs ----------
export function jobsHtml(jobs, { readOnly = false } = {}) {
  const J = S.jobs;
  const list = Array.isArray(jobs) ? jobs : [];
  const rows = list.slice(0, MAX_ROWS).map((j) => html`<tr data-job="${j.id}"><td><code>${j.type}</code></td><td>${chip({ tone: JOB_TONE[j.status] ?? 'off', word: J.status[j.status] ?? j.status })}</td><td>${j.attempts}/${j.max_attempts}</td><td>${whenText(j.run_after)}</td><td>${explained(j.last_error)}</td>
<td><span class="pp-set-actions">${button({ label: J.log, variant: 'quiet', size: 'sm', id: uid('job-log', j.id), action: 'job-log', ariaLabel: fmt(J.logAria, { type: j.type }) })}${['failed', 'paused', 'cancelled'].includes(j.status) && !j.askAgain && !j.type.startsWith('publish.post') ? button({ label: J.retry, variant: 'quiet', size: 'sm', id: uid('job-retry', j.id), action: 'job-retry', ariaLabel: fmt(J.retryAria, { type: j.type }), disabledReason: why(readOnly) }) : ''}${['queued', 'paused', 'failed'].includes(j.status) ? button({ label: J.cancel, variant: 'quiet', size: 'sm', id: uid('job-cancel', j.id), action: 'job-cancel', ariaLabel: fmt(J.cancelAria, { type: j.type }), disabledReason: why(readOnly) }) : ''}</span></td></tr>`);
  const runs = RUNNABLE.map((t) => html`<span data-job-type="${t}">${button({ label: fmt(J.run, { name: J.names[t] }), variant: 'quiet', size: 'sm', id: uid('job-run', t), action: 'job-run', ariaLabel: fmt(J.runAria, { name: J.names[t] }), disabledReason: why(readOnly) })}</span>`);
  return html`${card({ id: 'sys-run', title: J.runTitle, sub: J.runSub, body: html`<div class="pp-set-actions">${runs}</div>` })}
${card({ id: 'sys-jobs', title: J.title, body: list.length ? html`${table(J.title, J.head, rows)}${more(Math.min(list.length, MAX_ROWS), list.length)}` : html`<p class="pp-set-meta">${J.none}</p>` })}`;
}

/** Opens the log of one job in a dialog. */
export async function showJobLog(id, opener) {
  const r = await loadJobLog(id);
  const L = S.jobs;
  const rows = (r.events ?? []).slice(-MAX_ROWS).map((e) => html`<tr><td>${whenText(e.at)}</td><td>${chip({ tone: e.level === 'error' ? 'bad' : e.level === 'warn' ? 'warn' : 'off', word: e.level })}</td><td>${explained(e.message, e.level === 'error' || e.level === 'warn' ? 'error' : 'info')}</td></tr>`);
  createDialog({
    title: fmt(L.logTitle, { type: r.job.type }), opener,
    content: (body) => { body.innerHTML = String(rows.length ? table(L.logTitle, L.logHead, rows) : html`<p>${L.logNone}</p>`); },
    footer: [dialogButton(globalThis.document, { label: T.common.close, variant: 'quiet', role: 'cancel', onClick: (ev) => ev.currentTarget.closest('dialog')?.close() })],
    closeLabel: T.common.close,
  }).open();
}

export function jobActions(ctx) {
  const id = (el) => el.closest('[data-job]')?.getAttribute('data-job');
  return {
    'job-run': async (el) => { const type = el.closest('[data-job-type]').getAttribute('data-job-type'); await runJob(type); await ctx.reload(); ctx.focus?.(`[data-job-type="${type}"] [data-action]`); done(S.jobs.queued); },
    'job-retry': async (el) => { const row = id(el); await jobAction(row, 'retry'); await ctx.reload(); ctx.focus?.(`[data-job="${row}"] [data-action]`, '[data-action="job-run"]'); done(S.jobs.saidRetry); },
    'job-cancel': async (el) => { const row = id(el); await jobAction(row, 'cancel'); await ctx.reload(); ctx.focus?.(`[data-job="${row}"] [data-action]`, '[data-action="job-run"]'); done(S.jobs.saidCancel); },
    'job-log': (el) => showJobLog(id(el), el),
  };
}

// ---------- Health ----------
function pulseTable(rows, caption) {
  const P = S.health;
  if (!rows?.length) return html`<p class="pp-set-meta">${P.noJobs}</p>`;
  return table(caption, P.head, rows.map((t) => { const pct = failPercent(t); return html`<tr data-warn="${t.total >= 5 && pct >= 30}"><td>${t.type}</td><td>${t.total}</td><td>${t.succeeded}</td><td>${t.failed}</td><td>${pct === null ? P.noRate : `${pct}%`}</td></tr>`; }));
}

export function healthHtml({ doctor, pulse }) {
  const H = S.health;
  const sources = (doctor?.sources ?? []).map((s) => html`<tr><td><strong>${s.label}</strong></td><td>${chip({ tone: DOCTOR_TONE[s.status] ?? 'off', word: H.status[s.status] ?? s.status })}</td><td>${s.detail ? explained(s.detail, s.status === 'green' ? 'info' : 'error') : H.noDetail}</td></tr>`);
  const doc = card({ id: 'sys-doctor', title: H.doctorTitle, sub: H.doctorSub, head: button({ label: T.common.refresh, variant: 'quiet', size: 'sm', icon: 'refresh', action: 'health-refresh' }), body: sources.length ? table(H.doctorTitle, H.doctorHead, sources) : html`<p class="pp-set-meta">${H.noSources}</p>` });
  const groups = pulse?.errorGroups?.length ? html`<h3 class="pp-set-h3">${H.errorsTitle}</h3>${table(H.errorsTitle, H.errorsHead, pulse.errorGroups.map((g) => html`<tr><td>${g.type}</td><td>${g.last_error ? explained(g.last_error) : H.noMessage}</td><td>${g.count}</td></tr>`))}` : '';
  const pulseCard = pulse
    ? card({ id: 'sys-pulse', title: H.pulseTitle, body: html`<h3 class="pp-set-h3">${H.last24}</h3>${pulseTable(pulse.types24h, H.last24)}${groups}<h3 class="pp-set-h3">${H.last7}</h3>${pulseTable(pulse.types7d, H.last7)}` })
    : '';
  return html`${doc}${pulseCard}`;
}

// ---------- Costs and Kaggle ----------
function kaggleHtml(k, readOnly) {
  const K = S.kaggle;
  const rows = kaggleRows(k).map((r) => html`<tr><td>${fmt(K.account, { n: r.slot })}</td><td>${r.user}</td><td>${r.does}</td><td>${r.used}</td><td>${r.nearlyUsed ? chip({ tone: 'warn', word: K.nearly }) : r.configured ? chip({ tone: 'ok', word: K.ok }) : ''}</td></tr>`);
  const roles = Object.keys(K.roles).map((role) => html`<div class="field-box"><label class="field-label" for="kg-${role}">${K.roles[role]}</label><select class="input" id="kg-${role}" data-kg-role="${role}">${(k.accounts ?? []).map((a) => html`<option value="${a.slot}"${attr('selected', k.chosen?.[role] === a.slot ? true : null)}>${fmt(K.account, { n: a.slot })}${a.owner ? ` (${a.owner})` : a.configured ? '' : ` (${K.noToken})`}</option>`)}</select></div>`);
  return card({ id: 'sys-kaggle', title: K.title, sub: fmt(K.sub, { cloud: k.cloudOn ? '' : K.cloudOff }), head: button({ label: K.check, variant: 'quiet', size: 'sm', action: 'kaggle-check', disabledReason: why(readOnly) }),
    body: html`${table(K.title, K.head, rows)}<h3 class="pp-set-h3">${K.pickTitle}</h3><div class="pp-set-fields">${roles}</div><div class="pp-set-actions">${button({ label: K.save, variant: 'neo', action: 'kaggle-save', disabledReason: why(readOnly) })}</div>` });
}

export function costsHtml({ costs: c, kaggle }, { readOnly = false } = {}) {
  const C = S.costs;
  const stat = (id, label, value, sub) => html`<div class="pp-set-stat"><p class="pp-set-stat__label" id="${id}">${label}</p><p class="pp-set-stat__value" aria-labelledby="${id}">${value}</p><p class="pp-set-meta">${sub}</p></div>`;
  const stats = card({ id: 'sys-spend', title: C.title, sub: C.sub, body: html`<div class="pp-set-stats">${stat('cost-today', fmt(C.today, { day: c.day }), money(c.today), fmt(C.limit, { n: money(c.limits.dailyUsd) }))}${stat('cost-month', C.month, money(c.thisMonth), fmt(C.limit, { n: money(c.limits.monthlyUsd) }))}${stat('cost-job', C.perJob, money(c.limits.perJobMaxUsd), C.perJobSub)}</div><p class="pp-set-meta"><a href="#/settings/ai">${C.change}</a></p>` });
  const recent = c.recent?.length
    ? table(C.recentTitle, C.recentHead, c.recent.slice(0, MAX_ROWS).map((r) => html`<tr><td>${whenText(r.at)}</td><td>${r.provider}</td><td>${r.operation}</td><td>${money(r.estimated_usd)}</td><td>${r.actual_usd === null ? C.noActual : money(r.actual_usd)}${r.cached ? ` ${C.cached}` : ''}</td></tr>`))
    : html`<p class="pp-set-meta">${C.noCalls}</p>`;
  return html`${stats}${kaggle ? kaggleHtml(kaggle, readOnly) : ''}${card({ id: 'sys-calls', title: C.recentTitle, body: recent })}`;
}

export function costActions(ctx) {
  return {
    'kaggle-check': async () => { await checkKaggleAccounts(); await ctx.reload(); ctx.focus?.('[data-action="kaggle-check"]'); done(S.kaggle.saidChecked); },
    'kaggle-save': async () => {
      const accounts = Object.fromEntries([...ctx.root.querySelectorAll('[data-kg-role]')].map((s) => [s.getAttribute('data-kg-role'), Number(s.value)]));
      await saveKaggleRoles(accounts);
      await ctx.reload();
      ctx.focus?.('[data-action="kaggle-save"]');
      done(S.kaggle.saidSaved);
    },
    'health-refresh': async () => { await ctx.reload(); ctx.focus?.('[data-action="health-refresh"]'); done(S.health.saidRefreshed); },
  };
}

// ---------- Data flows and logs ----------
export function dataHtml({ flows, logs }) {
  const D = S.data;
  const rows = (flows?.flows ?? []).map((f) => html`<tr><td><strong>${f.name}</strong><span class="pp-set-meta">${explained(f.direction, 'info')}</span></td><td>${f.hosts?.length ? f.hosts.join(', ') : D.thisPc}</td><td>${explained(f.sends, 'info')}</td><td>${explained(f.cost, 'info')}</td><td>${chip({ tone: f.active ? 'ok' : 'off', word: f.active ? D.active : D.off })}</td></tr>`);
  const lines = (logs ?? []).slice(0, MAX_ROWS).map((l) => html`<tr><td>${whenText(l.ts)}</td><td>${chip({ tone: l.level === 'error' ? 'bad' : l.level === 'warn' ? 'warn' : 'off', word: l.level })}</td><td>${explained(l.msg, l.level === 'error' || l.level === 'warn' ? 'error' : 'info')}</td></tr>`);
  return html`${card({ id: 'sys-flows', title: D.flowsTitle, sub: flows?.note ? plainInfo(flows.note)?.plain : undefined, body: rows.length ? table(D.flowsTitle, D.flowsHead, rows) : html`<p class="pp-set-meta">${D.noFlows}</p>` })}
${card({ id: 'sys-logs', title: D.logsTitle, sub: D.logsSub, body: lines.length ? html`${table(D.logsTitle, D.logsHead, lines)}${more(Math.min((logs ?? []).length, MAX_ROWS), (logs ?? []).length)}` : html`<p class="pp-set-meta">${D.noLogs}</p>` })}`;
}


// ---------- Kaggle connection and the series card (System > Backup and Kaggle settings, Research and reports) ----------
const BATCH_TONE = Object.freeze({ done: 'ok', failed: 'bad' });

export function kaggleConnHtml(b, { readOnly = false, open = true } = {}) {
  const K = S.kaggleConn;
  const list = Array.isArray(b?.batches) ? b.batches : [];
  const rows = list.slice(0, 10).map((x) => {
    const notes = x.error ?? (x.result?.outcomes ? fmt(K.imported, { n: x.result.outcomes.filter((o) => o.status === 'imported').length }) : '');
    const onPc = x.result?.fallback?.length ? ` · ${fmt(K.onPc, { n: x.result.fallback.length })}` : '';
    return html`<tr><td>${whenText(x.created_at)}</td><td>${chip({ tone: BATCH_TONE[x.status] ?? 'off', word: x.status })}</td><td>${(x.sent?.length || x.contentIds?.length) ?? 0}</td><td>${x.bytes ? `${Math.round(x.bytes / 1024 ** 2)} MB` : ''}</td><td>${x.error ? explained(x.error) : short(notes)}${onPc}</td></tr>`;
  });
  const body = html`<div class="pp-set-actions">${button({ label: K.check, variant: 'quiet', action: 'kaggle-conn', disabledReason: why(readOnly) })}</div><p class="pp-set-meta" data-slot="kaggle-who">${b?.active ? K.on : K.off}</p>
<h3 class="pp-set-h3">${K.batchesTitle}</h3>${rows.length ? table(K.batchesTitle, K.batchesHead, rows) : html`<p class="pp-set-meta">${K.none}</p>`}`;
  return fold({ open, id: 'sys-kaggle-conn', title: K.title, state: b?.active ? K.on : K.off, sub: K.sub, body });
}

/** The series card: the list as text, saved on its own (not with the save bar). */
export function seriesHtml(series, { readOnly = false, open = true } = {}) {
  const R = S.series;
  return fold({ open, id: 'sys-series', title: R.title, sub: R.sub, body: html`<div class="field-box"><label class="field-label" for="series-json">${R.label}</label><textarea class="input" id="series-json" rows="10" spellcheck="false">${JSON.stringify(series ?? [], null, 2)}</textarea><p class="err" id="series-json-err" hidden>${R.invalid}</p></div>
<div class="pp-set-actions">${button({ label: R.save, variant: 'secondary', action: 'series-save', disabledReason: why(readOnly) })}</div>` });
}

export function connActions(ctx) {
  return {
    'kaggle-conn': async () => {
      const r = await checkKaggleConnection();
      const text = fmt(S.kaggleConn.ok, { user: r.username });
      const who = ctx.root.querySelector('[data-slot="kaggle-who"]');
      if (who) who.textContent = text;
      done(text);
    },
    'series-save': async () => {
      const box = ctx.root.querySelector('#series-json');
      const err = ctx.root.querySelector('#series-json-err');
      let list;
      try { list = JSON.parse(box.value); if (!Array.isArray(list)) throw new Error('not a list'); } catch {
        err.hidden = false;
        box.setAttribute('aria-invalid', 'true');
        box.setAttribute('aria-describedby', 'series-json-err');
        box.focus();
        throw new Error(S.series.invalid);
      }
      err.hidden = true;
      box.removeAttribute('aria-invalid');
      await saveSeries(list);
      await ctx.refresh();
      done(S.series.saved);
    },
  };
}

// ---------- Riso engine card (re-exported for the System > Research tab) ----------
// The card is wired into the system page by calling risoEngineActions(ctx) for the click handler.

/** Load engine data and render the Riso engine card HTML. Returns HTML string or empty string on error. */
export async function loadAndRenderRisoEngine({ api, readOnly = false } = {}) {
  const data = await loadRisoEngine({ api });
  return String(risoEngineHtml(data ?? {}, { readOnly }));
}

export { risoEngineHtml, risoEngineActions, loadRisoEngine };
