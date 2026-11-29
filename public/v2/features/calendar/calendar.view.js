// R4-V2 P6-CAL: Calendar markup. One week as 7 days (a grid on a PC, a list on a phone); each day is a button (the arrow keys move between them, Enter
// opens the day) followed by the things on it. ONE primary button on the page: Schedule on the first free slot, only when a video is ready.
// Every text comes from strings/en.js (block `calendar`); a title from the data is escaped by the html`` door, and a Hinglish title carries
// lang="hi-Latn". No inline style, no handler attribute: the route binds the click and key listeners.
import { html } from '../../core/dom.js';
import { pageHeader } from '../../ui/page-header.js';
import { button, icon, attr, fmt, plural, safeLang } from '../../ui/button.js';
import { tag } from '../../ui/tag.js';
import { loading, error } from '../../ui/state.js';
import { STRINGS } from '../../strings/en.js';
import { summaryText } from './calendar.model.js';
import { postingStrip, planStrip } from '../../shared/settings-strip.js';

const T = STRINGS.calendar;
const zoneName = (tz) => (tz === 'Asia/Kolkata' ? 'India' : String(tz).replace(/_/g, ' '));
const platformsText = (platforms) => platforms.map((p) => T.platforms[p] ?? p).join(', ');
const lang = (item) => attr('lang', safeLang(item.lang));
const link = (item) => html`<a class="cal-link" href="#/videos/${encodeURIComponent(item.videoId)}"${lang(item)}>${item.title}</a>`;

function videoItem(item) {
  const stage = item.kind === 'fix' ? 'fix' : item.kind === 'live' ? 'live' : 'scheduled';
  const why = item.kind === 'fix' && item.why ? html`<p class="cal-why">${item.why}</p>` : '';
  return html`<li class="cal-item${item.kind === 'fix' ? ' is-fix' : ''}"><span class="cal-time mono">${item.time}</span>${tag({ stage })}${link(item)}<span class="cal-pf">${platformsText(item.platforms)}</span>${why}</li>`;
}

const quiet = (action, item, label, text) => html`<button class="btn btn-quiet btn-sm" type="button" data-action="${action}" data-slot="${item.slotId}" aria-label="${fmt(label, { title: item.title })}">${text}</button>`;

function planItem(item) {
  const main = item.contentId
    ? html`<a class="btn btn-sm" href="#/videos/${encodeURIComponent(item.contentId)}" aria-label="${fmt(T.item.openLabel, { title: item.title })}">${T.item.open}</a>`
    : item.canMake ? html`<button class="btn btn-sm" type="button" data-action="make" data-slot="${item.slotId}" aria-label="${fmt(T.item.makeLabel, { title: item.title })}">${T.item.make}</button>` : '';
  const topic = item.contentId ? '' : item.topicId ? quiet('pick', item, T.item.changeLabel, T.item.changeTopic) : quiet('pick', item, T.item.pickLabel, T.item.pickTopic);
  const why = !item.contentId && !item.canMake ? html`<p class="cal-why">${item.reason}</p>` : '';
  return html`<li class="cal-item is-plan"><span class="cal-time mono">${T.item.plan}</span><p class="cal-plan-title">${item.title}</p>${item.status === 'in_production' ? html`<span class="cal-pf">${T.item.inProduction}</span>` : ''}${why}<div class="cal-act">${main}${topic}${quiet('edit', item, T.item.editLabel, T.item.edit)}</div></li>`;
}

function slotItem(item) {
  const ready = item.ready;
  if (!ready) return html`<li class="cal-item is-slot"><span class="cal-time mono">${item.time}</span><p class="cal-free">${T.item.slotFree}</p></li>`;
  return html`<li class="cal-item is-slot is-you"><span class="cal-time mono">${item.time}</span><p class="cal-free">${T.item.slotReadyHead} <q${attr('lang', safeLang(ready.lang))}>${ready.title}</q> ${T.item.slotReadyTail}</p><button class="btn btn-primary btn-sm" type="button" data-action="schedule" data-vid="${ready.id}">${T.item.schedule}</button></li>`;
}

const ITEM = Object.freeze({ live: videoItem, scheduled: videoItem, fix: videoItem, plan: planItem, slot: slotItem });

function dayHtml(day, focusDate) {
  const label = fmt(T.day.label, { weekday: day.weekday, date: day.label });
  const cls = `cal-day${day.isToday ? ' is-today' : ''}${day.isPast ? ' is-past' : ''}${day.later ? ' is-later' : ''}`;
  return html`<li class="${cls}"${attr('aria-current', day.isToday ? 'date' : null)}><h2 class="cal-dh"><button class="cal-pick" type="button" data-day="${day.date}" tabindex="${day.date === focusDate ? '0' : '-1'}" aria-label="${day.isToday ? `${label}, ${T.day.today}` : label}"><span class="cal-dn">${day.weekday}</span> <span class="cal-dd">${day.label}</span>${day.isToday ? html` <span class="cal-now">${T.day.today}</span>` : ''}</button></h2><ul class="cal-items">${day.items.map((i) => ITEM[i.kind](i))}</ul></li>`;
}

export const headerHtml = (week, ui) => pageHeader({ strip: fmt(T.strip, { zone: zoneName(ui.tz) }), title: T.title, summaryHtml: week ? summaryText(week.summary, ui.time) : '' });

function barHtml(week, ui) {
  return html`<div class="cal-bar"><div class="cal-nav" role="group" aria-label="${T.nav.label}">${button({ variant: 'icon', icon: 'chev-l', action: 'prev', ariaLabel: T.nav.prev })}<span class="cal-range" id="cal-range">${week.rangeText}</span>${button({ variant: 'icon', icon: 'chev-r', action: 'next', ariaLabel: T.nav.next })}${ui.isThisWeek ? '' : button({ label: T.nav.thisWeek, variant: 'quiet', action: 'thisweek' })}</div><p class="cal-keys">${T.keys.hint}</p></div>`;
}

function planHtml(ui) {
  const ps = planStrip(ui.settings);
  return html`<details class="cal-plan"><summary>${T.plan.heading}</summary><div class="cal-plan-body"><p>${T.plan.body}</p>${ps ? html`<p class="pp-strip" data-tone="${ps.tone}">${ps.text} <a class="pp-strip__link" data-strip="plan" href="${ps.href}">${ps.link}</a></p>` : ''} ${ui.planFailed ? html`<p class="cal-why">${T.plan.unavailable}</p>` : ''}<div class="cal-plan-act">${button({ label: T.plan.fill, action: 'fill' })}${button({ label: T.plan.replan, variant: 'quiet', action: 'replan' })}</div></div></details>`;
}

/** Phone only (CSS hides it on a PC): the rest of the week is one tap away. */
function moreHtml(week, ui) {
  if (!week.laterCount) return '';
  const text = ui.showAll ? T.more.shut : plural(week.laterCount, T.more.open);
  return html`<button class="btn btn-quiet cal-more" type="button" data-action="more" aria-expanded="${ui.showAll ? 'true' : 'false'}" aria-controls="cal-body">${text}</button>`;
}

/** The whole page. week = buildWeek(); ui = { tz, time, focusDate, isThisWeek, planFailed, settings? }. */
export function calendarHtml(week, ui) {
  const ps = postingStrip(ui.settings);
  const postingLink = ps ? html`<p class="pp-strip" data-tone="${ps.tone}">${ps.text} <a class="pp-strip__link" data-strip="posting" href="${ps.href}">${ps.link}</a></p>` : '';
  return html`${headerHtml(week, ui)}${postingLink}${barHtml(week, ui)}<p class="cal-error" id="cal-error" hidden></p><ol class="cal-week" id="cal-body" data-collapsed="${ui.showAll ? 'false' : 'true'}" aria-label="${fmt(T.nav.gridLabel, { range: week.rangeText })}">${week.days.map((d) => dayHtml(d, ui.focusDate))}</ol>${moreHtml(week, ui)}<p class="cal-note">${icon('image')}${T.note}</p>${planHtml(ui)}`;
}

export const loadingHtml = (ui) => html`${headerHtml(null, ui)}${loading({ shape: 'page' })}`;
export const loadFailedHtml = (what, ui) => html`${headerHtml(null, ui)}<div class="cal-stack">${error({ what, retryAction: 'retry' })}</div>`;
