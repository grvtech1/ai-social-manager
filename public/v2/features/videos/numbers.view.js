// 14 Nov 2026: draws the Numbers block of a video's page (numbers.model.js decides what it says). The text goes through html``, which escapes it.
import { html } from '../../core/dom.js';
import { STRINGS } from '../../strings/en.js';

const T = STRINGS.videos.numbers;
const fmt = (template, vars = {}) => String(template).replace(/\{(\w+)\}/g, (whole, key) => (key in vars ? String(vars[key]) : whole));

const rowHtml = (r) => html`<li class="vnum-row" data-platform="${r.platform}"><span class="vnum-name">${r.name}</span>${r.viewsText === null
  ? html`<span class="vnum-views vnum-none">${T.notIn}</span>`
  : html`<span class="vnum-views"><strong>${r.viewsText}</strong> ${r.views === 1 ? T.views.one : T.views.other}</span>`}${r.facts.length
  ? html`<span class="vnum-facts">${r.facts.map((f, i) => html`${i ? ' · ' : ''}<span class="vnum-fact">${f.label} <strong>${f.text}</strong></span>`)}</span>`
  : ''}${r.ago ? html`<span class="vnum-ago">${r.ago}</span>` : ''}</li>`;

/** The block, or nothing when the video has no numbers entry (not published anywhere yet). */
export function numbersHtml(model) {
  if (!model) return html``;
  return html`<section class="vnum" aria-labelledby="vnum-h"><h3 class="vnum-h" id="vnum-h">${T.title}${model.asOf ? html` <span class="vnum-asof">${fmt(T.latest, { ago: model.asOf })}</span>` : ''}</h3>${model.any ? '' : html`<p class="vnum-empty">${T.none}</p>`}<ul class="vnum-list">${model.rows.map(rowHtml)}</ul><p class="vnum-note">${T.note} <a href="#/stats">${T.seeStats}</a></p></section>`;
}
