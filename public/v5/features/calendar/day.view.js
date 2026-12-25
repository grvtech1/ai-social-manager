// App v5 Calendar: one open day as markup: its videos and its plans, each with ONE main action, and "Schedule a video" on a free day. Pure.
import { html } from '../../core/html.js';
import { STRINGS, fmt } from '../../strings/en.js';
import { home } from '../../strings/en.home.js';
import { CAL } from '../../strings/en.calendar.js';
import { longDay } from './calendar.model.js';
import { DAYS_ON_CALENDAR } from '../post/from-home.model.js';
import { editForm, leaveQuestion, topicForm } from './slot.view.js';

const W = home.week;
const D = CAL.day;
const S = CAL.slot;
const PLATFORM = STRINGS.post.platform;
const langOf = (x) => (x.lang ? html` lang="${x.lang}"` : '');

const platforms = (list) => html`<span class="hplats">${list.map((p) => html`<span class="plat p-${p.key}">${PLATFORM[p.key] ?? p.key}${p.time ? ` ${p.time}` : ''}</span>`)}</span>`;

const videoView = (e) => html`<li class="cal-item"><div class="cal-what"><span class="hst k-${e.kind}"><b>${e.time}</b> ${W.kind[e.kind]}</span><span class="ti"${langOf(e)}>${e.title}</span>${platforms(e.platforms)}</div>
<div class="cal-acts"><a class="btn k" href="#/post/${encodeURIComponent(e.id)}" data-focus="open:${e.id}">${D.openPost}<span class="sr">: ${e.title}</span></a></div></li>`;

/** The one main action of a plan: a button (make, choose a topic) or a link (open the video), or words when the app is at work. */
function mainAction(p, busy) {
  const name = html`<span class="sr">: ${p.title}</span>`;
  if (p.next.kind === 'make') return html`<button type="button" class="btn k" data-act="make" data-slot="${p.id}" data-focus="make:${p.id}"${busy ? html` aria-busy="true"` : ''}>${S.make}${name}</button>`;
  if (p.next.kind === 'topic') return html`<button type="button" class="btn k" data-act="topic" data-slot="${p.id}" data-focus="topic:${p.id}">${S.topic}${name}</button>`;
  if (p.next.kind === 'open') return html`<a class="btn k" href="${p.next.href}" data-focus="open:${p.id}">${S.open}${name}</a>`;
  if (p.next.kind === 'wait') return html`<span class="cal-wait">${S.making}</span> <a class="link" href="${p.next.href}" data-focus="open:${p.id}">${S.wait}${name}</a>`;
  return html`<button type="button" class="btn k" data-act="edit" data-slot="${p.id}" data-focus="edit:${p.id}">${S.edit}${name}</button>`;
}

const smaller = (p) => (p.open
  ? html`<button type="button" class="btn" data-act="edit" data-slot="${p.id}" data-focus="edit:${p.id}">${S.edit}<span class="sr">: ${p.title}</span></button>${p.contentId || p.next.kind === 'topic' ? '' : html`<button type="button" class="btn" data-act="topic" data-slot="${p.id}" data-focus="topic:${p.id}">${S.change}<span class="sr">: ${p.title}</span></button>`}`
  : '');

const makeNote = (p) => (p.next.kind === 'make' ? html`<p class="cal-help">${S.makeNote} <a class="link" href="#/settings/ai">${S.makeAi}</a></p>` : p.next.kind === 'topic' ? html`<p class="cal-help">${S.needsTopic}</p>` : '');

/** The planner's own note ("Score 0.494 ..."): a number for the app, nothing for him. */
const PLANNER_SCORE = /^Score [\d.]+/;

function planView(p, all) {
  const ui = { ...all, busy: all.busy === p.id };
  const here = ui.editing === p.id ? editForm(p, ui) : ui.picking === p.id ? topicForm(p, ui) : null;
  return html`<li class="cal-item plan${p.open ? '' : ' closed'}" data-slot-item="${p.id}"><div class="cal-what"><span class="hst cal-k-plan">${CAL.plan.in}: ${CAL.plan.status[p.status]}</span><b class="ti">${p.title}</b>${p.hook ? html`<span class="cal-more">${fmt(S.hook, { hook: p.hook })}</span>` : ''}${p.notes && !PLANNER_SCORE.test(p.notes) ? html`<span class="cal-more">${fmt(S.notes, { notes: p.notes })}</span>` : ''}</div>
${here ? html`${here}${ui.asking && ui.editing === p.id ? leaveQuestion() : ''}` : html`<div class="cal-acts">${mainAction(p, ui.busy)}${smaller(p)}</div>${p.open ? makeNote(p) : ''}`}${ui.slotSay?.id === p.id ? html`<p class="say${ui.slotSay.bad ? ' bad' : ''}" role="status">${ui.slotSay.text}</p>` : ''}</li>`;
}

function freeView(day, manual) {
  if (!day.free) return '';
  const line = html`<p class="cal-free"><b>${W.free}</b> ${fmt(D.free, { time: day.free.time })}</p>`;
  if (manual) return html`<div class="cal-free-box">${line}<p class="cal-help">${D.manual}</p></div>`;
  if (day.tooFar) return html`<div class="cal-free-box">${line}<p class="cal-help">${fmt(D.tooFar, { n: DAYS_ON_CALENDAR - 1 })}</p></div>`;
  return day.scheduleId
    ? html`<div class="cal-free-box">${line}<div class="cal-acts"><a class="btn k" href="#/post/${encodeURIComponent(day.scheduleId)}?day=${day.date}&amp;from=calendar" data-focus="schedule:${day.date}">${D.schedule}</a></div><p class="cal-help">${D.scheduleNote}</p></div>`
    : html`<div class="cal-free-box">${line}<p class="cal-help">${D.noReady}</p></div>`;
}

/**
 * The panel of the open day. ui = { editing, picking, ... } (the plan being edited, the form's state: see slot.view.js); manual = he posts by hand.
 * The heading takes the focus when the day opens, so a screen reader starts at the day.
 */
export function dayView(day, ui = {}, { manual = false } = {}) {
  const empty = !day.entries.length && !day.plans.length && !day.free;
  return html`<section class="cal-detail" aria-labelledby="cal-day-h"><div class="cal-dh"><h2 id="cal-day-h" tabindex="-1">${longDay(day.date)}${day.isToday ? html` <span class="tdy">${D.today}</span>` : ''}</h2><button type="button" class="btn" data-close>${D.close}</button></div>
${day.entries.length ? html`<h3>${D.videos}</h3><ul class="cal-list">${day.entries.map(videoView)}</ul>` : ''}
${day.plans.length ? html`<h3>${D.plans}</h3><ul class="cal-list">${day.plans.map((p) => planView(p, ui))}</ul>` : ''}
${freeView(day, manual)}${empty ? html`<p class="cal-help">${D.past}</p>` : ''}</section>`;
}
