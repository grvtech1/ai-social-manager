// App v5 (UI3 Settings slice C3): the Jobs card as markup. Pure: state in, markup out (core/html.js escapes every value, so a hostile job or file name
// is only text). Each job shows its phase (a word), when it last changed, what it made (the file's own name, never its folder) and its problem in plain
// words. Reading the log is a read; Run, Retry and Cancel are changes and are not drawn on a phone. Nothing here carries a style attribute.
import { html } from '../../core/html.js';
import { operations as S } from '../../strings/en.operations.js';
import { RUNNABLE } from './ops.model.js';
import { canRetry, canCancel, MAX_ROWS } from './ops.read.model.js';
import { fill, whenText } from './ops.text.model.js';
import { button, chip, rowView, listView, moreLine, unreadableLine, headView, lineView, stateLine, messageView, confirmView, laptopLine, jobTitle } from './ops.view.parts.js';
import { stopButton, stopLine } from './ops.stop.view.js';
import { jobName } from './ops.stop.model.js';

const TONE = new Map([['succeeded', 'ok'], ['running', 'ok'], ['failed', 'bad'], ['queued', 'off'], ['paused', 'off'], ['cancelled', 'off']]);
const phaseWord = (phase) => S.jobs.phase[phase] ?? S.jobs.phase.unknown;

function countLine(jobs) {
  if (!jobs.total) return S.jobs.none;
  return fill(jobs.total === 1 ? S.jobs.countOne : S.jobs.count, { n: jobs.total, ...jobs.counts });
}

function rowActions(row, { phone, locked, stopped }) {
  const buttons = [];
  if (row.id) buttons.push(button({ act: 'log', fid: `job-log:${row.id}`, key: row.id, part: 'jobs', label: S.jobs.log, aria: fill(S.jobs.logAria, { type: jobName(row.type) }) }));
  if (!phone && canRetry(row)) buttons.push(button({ act: 'act', kind: 'job-retry', key: row.id, fid: `job-retry:${row.id}`, part: 'jobs', label: S.jobs.retry, aria: fill(S.jobs.retryAria, { type: jobName(row.type) }), locked }));
  if (!phone && canCancel(row)) buttons.push(button({ act: 'act', kind: 'job-cancel', key: row.id, fid: `job-cancel:${row.id}`, part: 'jobs', label: S.jobs.cancel, aria: fill(S.jobs.cancelAria, { type: jobName(row.type) }), locked }));
  if (!phone) buttons.push(stopButton(row, { locked, stopped }));
  buttons.push(stopLine(row, { stopped }));
  return buttons;
}

function jobRow(row, ctx, timeZone) {
  const H = S.jobs.head;
  const tries = row.tries.done !== null && row.tries.max !== null ? fill(S.jobs.triesText, { a: row.tries.done, b: row.tries.max }) : S.unknown;
  const fields = [[H.changed, whenText(row.changed, timeZone) || S.unknown], [H.made, row.artifact || S.jobs.noArtifact], [H.tries, tries]];
  if (row.runAfter && row.phase === 'queued') fields.push([H.next, whenText(row.runAfter, timeZone) || S.unknown]);
  if (row.problem) fields.push([H.problem, row.problem]);
  return rowView({ title: jobTitle(row.type), chip: chip(TONE.get(row.phase) ?? 'off', phaseWord(row.phase)), fields, actions: rowActions(row, ctx) });
}

function runBlock({ phone, locked }) {
  if (phone) return laptopLine();
  const buttons = RUNNABLE.map((type) => {
    const name = S.jobs.names[type];
    return button({ act: 'act', kind: 'job-run', key: type, fid: `job-run:${type}`, part: 'jobs', label: fill(S.jobs.run, { name }), aria: fill(S.jobs.runAria, { name }), locked });
  });
  return html`<h4>${S.jobs.runTitle}</h4><p class="set-hint">${S.jobs.runSub}</p><div class="ops-act">${buttons}</div>`;
}

function logView(log, timeZone) {
  if (!log) return '';
  const E = S.jobs.logHead;
  const body = log.status === 'loading' ? html`<p class="ops-state" role="status">${S.loading}</p>`
    : log.status === 'failed' ? html`<p class="ops-state" role="alert">${S.jobs.logFailed}</p>`
      : log.events.length ? listView(fill(S.jobs.logTitle, { type: jobName(log.type) }), log.events.map((e) => rowView({ title: whenText(e.at, timeZone) || S.unknown, chip: chip(e.level === 'error' ? 'bad' : e.level === 'warn' ? 'warn' : 'off', S.data.level[e.level]), fields: [[E.message, e.text || S.noName]] })))
        : html`<p class="set-hint">${S.jobs.logNone}</p>`;
  return html`<div class="ops-log" role="region" aria-labelledby="ops-log-h"><div class="ops-head"><h4 id="ops-log-h" tabindex="-1" data-fid="log-head">${fill(S.jobs.logTitle, { type: jobName(log.type) })} <code class="ops-code">${log.type}</code></h4>${button({ act: 'close-log', fid: 'close-log', part: 'jobs', label: S.jobs.logClose })}</div>${body}</div>`;
}

/** The whole Jobs card (inside its section). */
export function jobsView(state, { phone, timeZone }) {
  const src = state.src.jobs;
  const locked = state.busy !== null || src.reading;
  const head = headView('jobs', { locked: state.busy !== null, busy: src.reading });
  const sub = html`<p class="set-hint">${S.jobs.sub}</p>`;
  const confirm = state.confirm?.part === 'jobs' ? confirmView(state.confirm) : '';
  if (src.status !== 'ready') return html`${head}${sub}${stateLine('jobs', src)}${messageView(state.notes.jobs, 'jobs')}`;
  const jobs = src.data;
  const rows = jobs.rows.slice(0, MAX_ROWS).map((row) => jobRow(row, { phone, locked, stopped: state.stopped }, timeZone));
  return html`${head}${sub}${lineView('jobs', countLine(jobs))}${runBlock({ phone, locked })}${messageView(state.notes.jobs, 'jobs')}${confirm}${rows.length ? listView(S.parts.jobs, rows) : ''}${moreLine(Math.min(jobs.rows.length, MAX_ROWS), jobs.total)}${unreadableLine(jobs.unreadable)}${logView(state.log, timeZone)}`;
}
