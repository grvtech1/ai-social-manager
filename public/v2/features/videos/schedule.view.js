// R4-V2 P4-B2: the Schedule view of the Videos list: the next 3 usual-time slots (the video in each, or a free slot) and the videos
// scheduled after them. Plain rows in the list's own style; the plan comes from videos.api.js scheduleSlots().
import { html } from '../../core/dom.js';
import { STRINGS } from '../../strings/en.js';
import { icon, attr, safeLang } from '../../ui/button.js';

const T = STRINGS.videos.schedule;

function slotRow(slot) {
  const inner = html`<span class="row-ico">${icon('clock')}</span><span class="vrow-body"><span class="row-t">${slot.label}</span><span class="row-s"><span${attr('lang', safeLang(slot.lang))}>${slot.videoId ? slot.title : T.free}</span></span></span>`;
  return slot.videoId ? html`<a class="vrow" href="#/videos/${encodeURIComponent(slot.videoId)}">${inner}</a>` : html`<div class="vrow">${inner}</div>`;
}

function laterRow(item) {
  return html`<a class="vrow" href="#/videos/${encodeURIComponent(item.id)}"><span class="row-ico">${icon('clock')}</span><span class="vrow-body"><span class="row-t"${attr('lang', safeLang(item.lang))}>${item.title}</span><span class="row-s"><span>${item.label}</span></span></span></a>`;
}

const section = (name, count, rows) => html`<section class="vgroup" aria-label="${name}"><h2 class="vgroup-h mono"><span>${name}</span>${count === null ? '' : html`<span>${count}</span>`}</h2><div class="vlist">${rows}</div></section>`;

/** scheduleHtml({ slots, later }) from scheduleSlots(). */
export function scheduleHtml({ slots = [], later = [] } = {}) {
  const nothing = !slots.some((s) => s.videoId) && later.length === 0;
  return html`${slots.length ? section(T.next, null, slots.map(slotRow)) : ''}${nothing ? html`<p class="vnote">${T.none}</p>` : ''}${later.length ? section(T.later, later.length, later.map(laterRow)) : ''}`;
}
