// App v5 Home: the week strip as markup. A day with a post is a link to that video; a free day opens the Post screen of a ready video, or the
// new video box when none is ready (he picks the time there: nothing is planned from here). Pure; no style attributes.
import { html } from '../../core/html.js';
import { STRINGS } from '../../strings/en.js';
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
  const inside = html`${day.free.time ? html`<b>${day.free.time}</b> ` : ''}<span>${W.free}</span> <span class="fill">${W.fill}</span><span class="sr"> ${day.weekday} ${day.day} ${readyId ? W.withReady : W.withNew}</span>`;
  return readyId
    ? html`<a class="slot" href="#/post/${encodeURIComponent(readyId)}" data-focus="free:${day.date}:${readyId}">${inside}</a>`
    : html`<button type="button" class="slot" data-new data-focus="free:${day.date}">${inside}</button>`;
}

const dayView = (day, readyId, manual) => html`<li class="dy${day.isToday ? ' today' : ''}"><h3><b>${day.day}</b> ${day.weekday}${day.isToday ? html` <span class="tdy">${W.today}</span>` : ''}</h3>${day.entries.length ? day.entries.map((e, i) => entryView(e, i, day)) : day.free ? freeView(day, readyId, manual) : html`<span class="slot past">${W.past}</span>`}</li>`;

/** days = buildStrip(...); readyId = the ready video a free day opens, or ''; manual = he posts by hand, so a free day offers nothing. */
export function weekView(days, readyId, { manual = false } = {}) {
  const words = manual ? W.noteManual : readyId ? W.note : W.noteNew;
  const note = days.some((d) => d.free) ? html` <span>${words}</span>` : '';
  return html`<h2 class="sec">${W.title}${note}</h2><ol class="week">${days.map((d) => dayView(d, readyId, manual))}</ol>`;
}
