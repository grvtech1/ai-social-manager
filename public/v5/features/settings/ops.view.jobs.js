// App v5 (UI3 Settings slice C3): "What the app is doing", and the timed jobs he can start, as markup. Pure: state in, markup out (core/html.js escapes every
// value, so a hostile job or file name is only text). A job is a row: what it does in plain words, its video, since when, and one way on. What did not finish
// comes first, then what runs, then what waits; what is over is folded into one line (ops.board.model.js). The question before a change, its answer and the
// log stand right under the row they belong to. Reading the log is a read; the other buttons are changes and are not drawn on a phone. No style attribute.
import { html } from '../../core/html.js';
import { operations as S } from '../../strings/en.operations.js';
import { RUNNABLE } from './ops.model.js';
import { canRetry, canCancel, MAX_ROWS } from './ops.read.model.js';
import { boardLine, boardOf, lastRun, sinceOf, triesLine } from './ops.board.model.js';
import { agoText, fill, plural, whenText } from './ops.text.model.js';
import { button, chip, flag, rowView, listView, moreLine, unreadableLine, stateLine, saidOf } from './ops.view.parts.js';
import { stopButton, stopLine } from './ops.stop.view.js';
import { jobName } from './ops.stop.model.js';

const J = S.jobs;
const B = S.board;
const postHref = (id) => `#/post/${encodeURIComponent(id)}`;

/** The connections that do not work, named: the page starts with them. */
const brokenOf = (state) => (state.src.health.data?.doctor.rows ?? []).filter((r) => r.status === 'red').map((r) => r.label);

/** The first line: how the work stands and what is broken, then how old this page is. */
export function headline(state, { now }) {
  const src = state.src.jobs;
  const work = src.data ? boardLine(boardOf(src.data.rows, now)) : src.status === 'failed' ? B.unread : S.loading;
  const broken = brokenOf(state);
  const also = broken.length ? html` ${plural(broken.length, S.health.problems, { list: broken.join(', ') })}` : '';
  const go = broken.length ? html`<button type="button" class="tlink" data-ops="see" data-part="health" data-fid="go:health">${S.health.seeIt}</button>` : '';
  const age = state.readAt === null ? '' : html`<p class="ops-ago">${fill(S.updated.text, { ago: agoText(now - state.readAt, S.updated) })} <button type="button" class="tlink" data-ops="look" data-part="jobs" data-fid="look"${flag('aria-disabled="true"', state.busy !== null)}>${S.updated.again}</button></p>`;
  return html`<p class="ops-headline" role="status">${work.replace(/(\d) /g, '$1\u00a0')}${also}</p>${go}${age}`;
}

function rowActions(row, { phone, locked, stopped, lead }) {
  const buttons = [];
  const act = (kind, label, aria, primary = false) => button({ act: 'act', kind, key: row.id, fid: `${kind}:${row.id}`, part: 'jobs', label, aria: fill(aria, { type: jobName(row.type) }), primary, locked });
  const failed = row.phase === 'failed';
  if (!phone && canRetry(row)) buttons.push(act('job-retry', J.retry, J.retryAria, lead));
  else if (failed && row.contentId) buttons.push(html`<a class="btn sm${lead && !phone ? ' k' : ''}" href="${postHref(row.contentId)}">${B.openVideo}</a>`);
  if (!phone && canCancel(row)) buttons.push(failed ? act('job-cancel', J.leave, J.leaveAria) : act('job-cancel', J.cancel, J.cancelAria));
  if (!phone) buttons.push(stopButton(row, { locked, stopped }));
  if (row.id) buttons.push(button({ act: 'log', fid: `job-log:${row.id}`, key: row.id, part: 'jobs', label: J.log, aria: fill(J.logAria, { type: jobName(row.type) }) }));
  return html`${buttons}`;
}

/** The log of a job, under its row: the program name of the job stands here, for a question to somebody who knows the app. */
function logView(log, timeZone) {
  const E = J.logHead;
  const lines = (events) => listView(fill(J.logTitle, { type: jobName(log.type) }), events.map((e) => rowView({ title: whenText(e.at, timeZone) || S.unknown, chip: chip(e.level === 'error' ? 'bad' : e.level === 'warn' ? 'warn' : 'off', S.data.level[e.level]), fields: [[E.message, e.text || S.noName]] })));
  const body = log.status === 'loading' ? html`<p class="ops-state" role="status">${S.loading}</p>`
    : log.status === 'failed' ? html`<p class="ops-state" role="alert">${J.logFailed}</p>`
      : log.events.length ? lines(log.events) : html`<p class="set-hint">${J.logNone}</p>`;
  return html`<div class="ops-log" role="region" aria-labelledby="ops-log-h"><div class="ops-head"><h5 id="ops-log-h" tabindex="-1" data-fid="log-head">${fill(J.logTitle, { type: jobName(log.type) })} <code class="ops-code">${log.type}</code></h5>${button({ act: 'close-log', fid: 'close-log', part: 'jobs', label: J.logClose })}</div>${body}</div>`;
}

function jobRow(row, state, ctx) {
  const failed = row.phase === 'failed';
  const about = row.title ? html`<p class="ops-about">${row.contentId ? html`<a href="${postHref(row.contentId)}">${row.title}</a>` : row.title}</p>` : '';
  const more = [triesLine(row), row.artifact ? fill(J.made, { name: row.artifact }) : ''].filter(Boolean).join(' ');
  const said = row.id && state.at.jobs === row.id ? saidOf(state, 'jobs') : '';
  const log = row.id && state.log?.id === row.id ? logView(state.log, ctx.timeZone) : '';
  return html`<li class="ops-job" data-phase="${row.phase}"><div class="ops-item"><div class="ops-what"><p class="ops-name">${jobName(row.type)}</p>${about}<p class="ops-line"${failed ? html` data-tone="bad"` : ''}>${sinceOf(row, ctx)}${more ? html`. <span>${more}</span>` : ''}</p>${row.problem ? html`<p class="ops-why">${row.problem}</p>` : ''}${stopLine(row, ctx)}</div><div class="ops-act">${rowActions(row, ctx)}</div></div>${said}${log}</li>`;
}

/** The work of the app: what waits for him, what goes on, and one line for what is over. */
export function jobsView(state, ctx) {
  const src = state.src.jobs;
  if (src.status !== 'ready') return html`${stateLine('jobs', src)}${saidOf(state, 'jobs')}`;
  const board = boardOf(src.data.rows, ctx.now);
  const row = (more) => (r, i) => jobRow(r, state, { ...ctx, locked: state.busy !== null || src.reading, stopped: state.stopped, lead: more && i === 0 });
  const live = [...board.failed.map(row(true)), ...[...board.running, ...board.waiting].map(row(false))];
  const done = board.done.slice(0, MAX_ROWS);
  const open = (ctx.picks?.open ?? []).includes('jobs');
  const shown = [...board.failed, ...board.running, ...board.waiting, ...(open ? done : [])].map((r) => r.id);
  const loose = shown.includes(state.at.jobs) ? '' : saidOf(state, 'jobs'); // its row is gone: the answer still has a place
  const log = state.log && !shown.includes(state.log.id) ? logView(state.log, ctx.timeZone) : '';
  const fold = done.length ? html`<button type="button" class="ops-fold" data-ops="open" data-part="jobs" data-fid="open:jobs" aria-expanded="${open ? 'true' : 'false'}" aria-controls="ops-b-jobs">${fill(B.doneLine, { n: board.done.length })}</button><div class="ops-body" id="ops-b-jobs"${flag('hidden', !open)}><ul class="ops-jobs" aria-label="${B.done}">${done.map(row(false))}</ul>${moreLine(done.length, board.done.length)}</div>` : '';
  return html`${loose}${live.length ? html`<ul class="ops-jobs" aria-label="${S.sheets.now}">${live}</ul>` : ''}${log}${fold}${unreadableLine(src.data.unreadable)}`;
}

/** The timed jobs he can start himself, one row each. The backup is one of them too: it has a row of its own (ops.view.backup.js). */
export function runView(state, ctx) {
  const src = state.src.jobs;
  const locked = state.busy !== null || src.reading;
  const rows = RUNNABLE.filter((type) => type !== 'ops.backup').map((type) => {
    const w = J.rows[type];
    const last = lastRun(type, src.data?.rows, ctx.timeZone);
    const go = ctx.phone || src.status !== 'ready' ? '' : html`<div class="ops-act">${button({ act: 'act', kind: 'job-run', key: type, fid: `job-run:${type}`, part: 'run', label: w.button, aria: `${w.name}: ${w.button}`, small: false, locked })}</div>`;
    return html`<div class="ops-run"><div class="ops-item"><div class="ops-what"><h4>${w.name}</h4><p class="ops-does">${w.does}</p>${last ? html`<p class="ops-line">${last}</p>` : ''}</div>${go}</div>${state.at.run === type ? saidOf(state, 'run') : ''}</div>`;
  });
  return html`${rows}${RUNNABLE.includes(state.at.run) && state.at.run !== 'ops.backup' ? '' : saidOf(state, 'run')}`;
}
