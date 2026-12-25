// App v5 Calendar: "Plan the next 30 days": the two buttons, and under them the list of exactly which days a press would change.
// Nothing is sent until he confirms the list. Pure.
import { html } from '../../core/html.js';
import { fmt } from '../../strings/en.js';
import { CAL } from '../../strings/en.calendar.js';
import { longDay } from './calendar.model.js';

const C = CAL.change;
const short = (date) => longDay(date).replace(/^(\w{3})\w*,/, '$1,'); // 'Sat, 26 December'

export const changeButtons = (open) => html`<section class="cal-plan" aria-labelledby="cal-plan-h"><h2 id="cal-plan-h">${C.heading}</h2><p class="cal-help">${C.line}</p>
<div class="cal-acts"><button type="button" class="btn" data-act="fill" aria-expanded="${open === 'fill' ? 'true' : 'false'}" aria-controls="cal-change" data-focus="plan:fill">${C.fill}</button><button type="button" class="btn" data-act="again" aria-expanded="${open === 'again' ? 'true' : 'false'}" aria-controls="cal-change" data-focus="plan:again">${C.again}</button></div>
<div id="cal-change"></div></section>`;

const rowView = (r) => html`<li>${r.adds > 1 ? fmt(C.rowMany, { day: short(r.date), n: r.adds }) : fmt(C.row, { day: short(r.date) })}${r.replaces.map((t) => html` <span class="cal-was">${fmt(C.replaces, { title: t })}</span>`)}</li>`;

/**
 * The open question. state = { mode, phase: 'loading' | 'ready' | 'failed' | 'working' | 'done', preview, why, say }.
 * preview = previewChange(...): the days, and the days that are left alone.
 */
export function changePanel(state) {
  const again = state.mode === 'again';
  const title = again ? C.againTitle : C.fillTitle;
  const head = html`<h3 id="cal-change-h" tabindex="-1">${title}</h3>`;
  if (state.phase === 'loading') return html`<div class="cal-panel" role="status">${head}<p>${C.loading}</p></div>`;
  if (state.phase === 'failed') return html`<div class="cal-panel" role="alert">${head}<p class="say bad">${fmt(C.failed, { why: state.why })}</p><div class="cal-acts"><button type="button" class="btn" data-act="cancel-change">${C.cancel}</button></div></div>`;
  if (state.phase === 'done') return html`<div class="cal-panel">${head}<p class="say" role="status">${state.say}</p><div class="cal-acts"><button type="button" class="btn" data-act="cancel-change">${C.close}</button></div></div>`;
  const p = state.preview;
  const line = fmt(again ? C.againLine : C.fillLine, { from: short(p.start), to: short(p.end) });
  const left = p.untouched ? html`<p class="cal-help">${p.untouched === 1 ? C.untouchedOne : fmt(C.untouched, { n: p.untouched })}</p>` : '';
  if (!p.count) return html`<div class="cal-panel">${head}<p>${line}</p><p>${C.nothing}</p>${left}<div class="cal-acts"><button type="button" class="btn" data-act="cancel-change">${C.cancel}</button></div></div>`;
  const confirm = p.count === 1 ? C.confirmOne : fmt(again ? C.confirmAgain : C.confirmFill, { n: p.count });
  const working = state.phase === 'working' || state.phase === 'sending';
  const sending = state.phase === 'sending';
  return html`<div class="cal-panel" aria-labelledby="cal-change-h">${head}<p>${line}</p><p class="cal-cost">${C.cost}</p>
<p id="cal-change-list-h">${C.list}</p><ul class="cal-days" aria-labelledby="cal-change-list-h">${p.days.map(rowView)}</ul>${left}
<div class="cal-acts"><button type="button" class="btn k" data-act="confirm-change"${working ? html` aria-busy="true" aria-disabled="true"` : ''}>${working ? C.working : confirm}</button>${sending ? '' : html`<button type="button" class="btn" data-act="cancel-change">${C.cancel}</button>`}</div>
<p class="say${state.bad ? ' bad' : ''}" role="status">${sending ? C.sending : state.say ?? ''}</p></div>`;
}
