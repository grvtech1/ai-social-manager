// App v5 Calendar: the two small forms of a plan, drawn inside the plan's own row: Edit (title, hook, day, status, notes) and Choose a topic.
// Pure. The rules are the v2 Calendar's own (public/v2/features/calendar/calendar.slot.js): one set of checks for both screens.
import { html } from '../../core/html.js';
import { fmt } from '../../strings/en.js';
import { CAL } from '../../strings/en.calendar.js';
import { STATUSES, slotForm, topicOptions } from '../../../v2/features/calendar/calendar.slot.js';

const F = CAL.form;
const P = CAL.pick;

const field = (id, label, control, problem) => html`<div class="cal-field"><label for="${id}">${label}</label>${control}${problem ? html`<p class="say bad" id="${id}-err">${problem}</p>` : ''}</div>`;
const bad = (problem) => (problem ? html` aria-invalid="true"` : '');
const described = (id, problem) => (problem ? html` aria-describedby="${id}-err"` : '');

/** ui = { values?, problems?, busy?, formSay? }: values the form shows (else the plan's own), what is wrong with them, whether Save is at work. */
export function editForm(p, ui = {}) {
  const v = ui.values ?? slotForm({ title: p.title, hook: p.hook, notes: p.notes, date: p.date, status: p.status });
  const pr = ui.problems ?? {};
  const text = (name, problem) => html` id="f-${name}" name="${name}"${bad(problem)}${described(`f-${name}`, problem)}`;
  return html`<form class="cal-form" data-form="edit" data-slot="${p.id}" novalidate aria-labelledby="f-h">
<h4 id="f-h">${F.title}</h4>
${field('f-title', F.name, html`<input class="cal-in" type="text" maxlength="200" value="${v.title}"${text('title', pr.title)}>`, pr.title && F.problems.title)}
${field('f-hook', F.hook, html`<textarea class="cal-in" rows="2" maxlength="300"${text('hook')}>${v.hook}</textarea>`)}
${field('f-date', F.day, html`<input class="cal-in" type="date" value="${v.date}"${text('date', pr.date)}>`, pr.date && F.problems.date)}
${field('f-status', F.status, html`<select class="cal-in"${text('status', pr.status)}>${STATUSES.map((s) => html`<option value="${s}"${s === v.status ? ' selected' : ''}>${CAL.plan.statusPick[s]}</option>`)}</select><p class="cal-help">${F.statusHelp}</p>`, pr.status && F.problems.status)}
${field('f-notes', F.notes, html`<textarea class="cal-in" rows="3" maxlength="600"${text('notes')}>${v.notes}</textarea>`)}
<div class="cal-acts"><button type="submit" class="btn k"${ui.busy ? html` aria-busy="true"` : ''}>${ui.busy ? F.saving : F.save}</button><button type="button" class="btn" data-act="cancel" data-slot="${p.id}">${F.cancel}</button></div>
<p class="say bad" role="alert">${ui.formSay ?? ''}</p></form>`;
}

/** The question before an unsaved edit is thrown away: Keep editing is the first button and the one that has the focus. */
export const leaveQuestion = () => html`<div class="cal-ask" role="alertdialog" aria-labelledby="ask-h" aria-describedby="ask-l"><h4 id="ask-h">${F.leaveTitle}</h4><p id="ask-l">${F.leaveLine}</p><div class="cal-acts"><button type="button" class="btn k" data-act="leave-cancel" id="ask-keep">${F.leaveKeep}</button><button type="button" class="btn" data-act="leave-go">${F.leaveGo}</button></div></div>`;

/** ui = { topics: { state: 'loading' | 'ready' | 'failed', list?, why? }, busy?, formSay? }. */
export function topicForm(p, ui = {}) {
  const t = ui.topics ?? { state: 'loading' };
  const head = html`<h4 id="t-h">${P.title}</h4>`;
  const cancel = html`<button type="button" class="btn" data-act="cancel" data-slot="${p.id}">${F.cancel}</button>`;
  if (t.state === 'loading') return html`<div class="cal-form" role="status">${head}<p>${P.loading}</p></div>`;
  if (t.state === 'failed') return html`<div class="cal-form" role="alert">${head}<p class="say bad">${fmt(P.failed, { why: t.why })}</p><div class="cal-acts">${cancel}</div></div>`;
  const options = topicOptions(t.list);
  if (!options.length) return html`<div class="cal-form">${head}<p>${P.empty}</p><div class="cal-acts">${cancel}</div></div>`;
  return html`<form class="cal-form" data-form="topic" data-slot="${p.id}" novalidate aria-labelledby="t-h">${head}
<div class="cal-field"><label for="t-pick">${P.label}</label><select class="cal-in" id="t-pick" name="topic"><option value="">${P.title}</option>${options.map((o) => html`<option value="${o.value}"${o.lang ? html` lang="${o.lang}"` : ''}${o.value === p.topicId ? ' selected' : ''}>${o.label}</option>`)}</select><p class="cal-help">${P.help}</p></div>
<div class="cal-acts"><button type="submit" class="btn k"${ui.busy ? html` aria-busy="true"` : ''}>${P.use}</button>${cancel}</div>
<p class="say bad" role="alert">${ui.formSay ?? ''}</p></form>`;
}
