// App v5 Home: the week strip as markup. A day with a post is a link to that video; a free day opens the Post screen of a ready video with that
// day filled in (nothing is planned from here), or the new video box when none is ready. Pure; no style attributes.
import { html } from '../../core/html.js';
import { STRINGS, fmt } from '../../strings/en.js';
import { home } from '../../strings/en.home.js';
import { frameClass, pictureView } from './now.view.js';

const W = home.week;
const PLATFORM = STRINGS.post.platform;
const langOf = (x) => (x.lang ? html` lang="${x.lang}"` : '');

const platformsView = (list) => html`<span class="hplats">${list.map((p) => html`<span class="plat p-${p.key}">${PLATFORM[p.key] ?? p.key}${p.time ? ` ${p.time}` : ''}</span>`)}</span>`;

// The first video of a day has its frame; another one the same day is a line under it.
const entryView = (e, i, day) => html`<a class="en${i ? ' also' : ''}" href="#/post/${encodeURIComponent(e.id)}" data-focus="day:${day.date}:${e.id}">${i ? '' : html`<span class="${frameClass(e)}">${pictureView(e)}</span>`}<span class="et"><span class="hst k-${e.kind}"><b>${e.time}</b> ${W.kind[e.kind]}</span><span class="ti"${langOf(e)}>${e.title}</span>${platformsView(e.platforms)}</span></a>`;

function freeView(day, readyId, manual) {
  if (manual) return html`<span class="slot past">${W.free}</span>`;
  const inside = html`<span>${W.free}</span> <span class="fill">${W.fill}</span><span class="sr"> ${day.weekday} ${day.day} ${readyId ? W.withReady : W.withNew}</span>`;
  return readyId
    ? html`<a class="slot" href="#/post/${encodeURIComponent(readyId)}?day=${day.date}" data-focus="free:${day.date}:${readyId}">${inside}</a>`
    : html`<button type="button" class="slot" data-new data-focus="free:${day.date}">${inside}</button>`;
}

const dayView = (day, readyId, manual) => html`<li class="dy${day.isToday ? ' today' : ''}"><h3><b>${day.day}</b> ${day.weekday}${day.isToday ? html` <span class="tdy">${W.today}</span>` : ''}</h3>${day.entries.length ? day.entries.map((e, i) => entryView(e, i, day)) : day.free ? freeView(day, readyId, manual) : html`<span class="slot past">${W.past}</span>`}</li>`;

/** days = buildStrip(...); readyId = the ready video a free day opens, or ''; manual = he posts by hand, so a free day offers nothing;
 *  first = no video yet: the card above already says how to start one. */
export function weekView(days, readyId, { manual = false, first = false } = {}) {
  const free = days.find((d) => d.free)?.free;
  const time = free?.time && !manual ? ` ${fmt(W.usual, { time: free.time })}` : '';
  const words = manual ? W.noteManual : first ? '' : `${readyId ? W.note : W.noteNew}${readyId ? time : ''}`;
  const note = free && words ? html` <span>${words}</span>` : '';
  return html`<h2 class="sec">${W.title}${note}</h2><ol class="week">${days.map((d) => dayView(d, readyId, manual))}</ol>`;
}

/** The way in to the Calendar, under the strip. It is not part of the strip, which stays only days. */
export const calendarLink = () => html`<p class="cal-wk-more"><a class="link" href="#/calendar" data-focus="week:calendar">${W.calendar}</a></p>`;
