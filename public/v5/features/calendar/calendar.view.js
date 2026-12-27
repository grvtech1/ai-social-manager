// App v5 Calendar: the page head and the week of seven day buttons, as markup. Pure; no style attributes.
// A day is ONE button (arrow keys move between days, Enter opens it); what is inside it is only read, so no link or button sits inside another.
import { html } from '../../core/html.js';
import { fmt } from '../../strings/en.js';
import { home } from '../../strings/en.home.js';
import { CAL } from '../../strings/en.calendar.js';
import { pictureOf, videoPicture } from '../../ui/video-picture.js';

const W = home.week;
const SHOWN = 3; // lines in a day button; the rest is "+N more" (the day opens to the whole list)
const langOf = (x) => (x.lang ? html` lang="${x.lang}"` : '');

/** The headline says the state once the days are read; the name of the page until then. */
function stateWords(taken, isThisWeek) {
  if (taken === null) return CAL.title;
  const words = isThisWeek ? CAL.week.state : CAL.week.other;
  return taken === 0 ? words.none : taken === 1 ? words.one : fmt(words.many, { n: taken });
}

export const headView = ({ range = '', isThisWeek = true, busy = false, taken = null } = {}) => html`<div class="cal-head">
<h1 class="sec">${stateWords(taken, isThisWeek)}</h1>
<nav class="cal-nav" aria-label="${CAL.week.nav}"><button type="button" class="btn" data-go="prev"${busy ? html` aria-busy="true"` : ''}>${CAL.week.prev}</button><button type="button" class="btn" data-go="now"${isThisWeek ? html` aria-current="date"` : ''}>${CAL.week.now}</button><button type="button" class="btn" data-go="next"${busy ? html` aria-busy="true"` : ''}>${CAL.week.next}</button></nav>
<p class="cal-range" id="cal-range" role="status" aria-live="polite">${range ? fmt(CAL.week.heading, { range }) : ''}</p></div>`;

// Only a real picture: a slip would repeat the title that stands right under it, in a narrow day.
const smallPicture = (e) => (pictureOf(e) ? html`<span class="cal-pic" aria-hidden="true">${videoPicture(e, { lazy: true })}</span>` : '');

/** The lines a day shows: its videos (Home's words), its open plans, and whether it is free. */
function linesOf(day, first) {
  const videos = day.entries.map((e) => html`<span class="cal-line">${smallPicture(e)}<span class="hst k-${e.kind}"><b>${e.time}</b> ${W.kind[e.kind]}</span><span class="ti"${langOf(e)}>${e.title}</span></span>`);
  const plans = day.plans.filter((p) => p.open).map((p) => html`<span class="cal-line plan"><span class="hst cal-k-plan">${CAL.plan.in}</span><span class="ti">${p.title}</span></span>`);
  const free = day.free && !plans.length ? [html`<span class="cal-line free"><span class="hst cal-k-free"><b>${W.free}</b> ${day.free.time}</span><span class="cal-add${first ? ' btn y' : ''}">${CAL.add}</span></span>`] : [];
  const all = [...videos, ...plans, ...free];
  if (!all.length) return [html`<span class="cal-line past">${W.past}</span>`];
  return all.length > SHOWN ? [...all.slice(0, SHOWN - 1), html`<span class="cal-line more">${fmt(CAL.more, { n: all.length - SHOWN + 1 })}</span>`] : all;
}

const dayView = (day, { focus, open, first }) => html`<li class="dy${day.isToday ? ' today' : ''}${day.gone ? ' gone' : ''}${open ? ' open' : ''}"><button type="button" class="cal-day" data-day="${day.date}" data-focus="day:${day.date}" tabindex="${day.date === focus ? '0' : '-1'}" aria-label="${day.name}" aria-expanded="${open ? 'true' : 'false'}" aria-controls="cal-day-slot"${day.isToday ? html` aria-current="date"` : ''}><span class="dh"><b>${day.day}</b> ${day.weekday}${day.isToday ? html` <span class="tdy">${W.today}</span>` : ''}</span>${linesOf(day, first)}</button></li>`;

/** week = buildWeek(...); focus = the date the arrow keys are on; open = the date of the open day, or ''. */
export const weekView = (week, { focus, open = '' }) => {
  // The first free day's "+ Add" is the page's one black button.
  const first = week.days.find((d) => d.free && !d.plans.some((p) => p.open))?.date;
  return html`<ol class="week cal-week" aria-label="${CAL.week.days}">${week.days.map((d) => dayView(d, { focus, open: d.date === open, first: d.date === first }))}</ol><p class="cal-keys">${CAL.week.keys}</p>`;
};

export const loadingView = () => html`<p class="cal-state" role="status">${CAL.loading}</p>`;
export const failedView = (why) => html`<div class="cal-state bad" role="alert"><p>${fmt(CAL.failed, { why })}</p><button type="button" class="btn" data-retry>${CAL.retry}</button></div>`;
export const noteView = (text) => html`<p class="cal-note" role="status">${text}</p>`;
