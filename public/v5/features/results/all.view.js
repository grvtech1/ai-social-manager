// Results: every video in one list, and two of them side by side.
import { html } from '../../core/html.js';
import { STRINGS, fmt } from '../../strings/en.js';
import { isHinglish, PLATFORMS } from '../../../v2/features/stats/best-of.js';
import { picksFull } from './all.model.js';

const R = STRINGS.results;
const T = R.all;
const names = STRINGS.post.platform;
const number = n => n.toLocaleString('en-IN', { maximumFractionDigits: 1 });
const day = at => at ? new Date(at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '';
const lang = title => isHinglish(title) ? html` lang="hi-Latn"` : '';

function videoRow({ contentId, title, publishedAt, platforms }, picked) {
  const on = picked.includes(contentId);
  const closed = !on && picksFull(picked);
  return html`<li class="res-video">
    <div class="res-video-name"><b${lang(title)}>${title}</b><small>${day(publishedAt)}</small></div>
    <dl>${PLATFORMS.filter(p => platforms[p]).map(p => html`<div><dt class="res-name res-${p}">${names[p]}</dt>
      <dd>${platforms[p].views === null ? R.reasons.no_number : number(platforms[p].views)}</dd></div>`)}</dl>
    <label class="res-pick"><input type="checkbox" data-pick="${contentId}"${on ? html` checked` : ''}${closed ? html` disabled` : ''}>
      ${T.pick}<span class="sr"${lang(title)}> ${title}</span></label></li>`;
}

export function allView(rows, { shown, picked }) {
  return html`<ul class="res-videos">${rows.slice(0, shown).map(row => videoRow(row, picked))}</ul>
    ${rows.length > shown ? html`<button type="button" class="btn" data-more>${fmt(T.more, { n: rows.length })}</button>` : ''}`;
}

export function pickBarView(picked) {
  if (!picked.length) return '';
  const full = picksFull(picked);
  return html`<p>${full ? T.two : T.one}</p>
    <div>${full ? html`<button type="button" class="btn k" data-compare>${T.compare}</button>` : ''}
    <button type="button" class="btn" data-unpick>${T.clear}</button></div>`;
}

function cell(row, side) {
  const value = row[side];
  if (value === null) return html`<td>${R.reasons.no_number}</td>`;
  const shown = row.unit === 'count' ? number(value) : fmt(R[row.unit], { n: number(value) });
  return html`<td><strong>${shown}</strong>${row.ahead === side ? html` <span class="res-ahead">${T.ahead}</span>` : ''}</td>`;
}

function platformTable({ platform, trials, rows }, titles) {
  return html`<table class="res-table"><caption class="res-name res-${platform}">${names[platform]}</caption>
    <thead><tr><th scope="col">${T.number}</th>${titles.map((t, i) => html`<th scope="col"><span${lang(t)}>${t}</span>${trials[i] ? html` <small>${T.trial}</small>` : ''}</th>`)}</tr></thead>
    <tbody>${rows.map(row => html`<tr><th scope="row">${T.metrics[row.key]}</th>${cell(row, 'a')}${cell(row, 'b')}</tr>`)}</tbody></table>${trials.includes(true) ? html`<p class="res-note">${T.trialNote}</p>` : ''}`;
}

export function compareView({ titles, platforms }) {
  return html`<div class="res-compare"><div class="res-heading"><h3 id="res-compare-title" tabindex="-1">${T.compareTitle}</h3>
      <button type="button" class="btn" data-unpick>${T.close}</button></div>
    ${platforms.length ? html`<p class="res-note">${T.sameAge}</p>${platforms.map(p => platformTable(p, titles))}`
      : html`<p>${titles.map((t, i) => html`${i ? ' · ' : ''}<b${lang(t)}>${t}</b>`)}</p><p class="res-note">${T.noShared}</p>`}</div>`;
}

/** The whole block. The list, the bar and the comparison are redrawn on their own (all.page.js). */
export function allSection(rows, state) {
  return html`<section class="res-all" aria-labelledby="res-all-title">
    <h2 id="res-all-title" tabindex="-1">${T.title}</h2><p class="res-note">${T.note}</p>
    <div id="res-compare"></div>
    <div id="res-list">${allView(rows, state)}</div>
    <div id="res-pick-bar" class="res-pick-bar" role="status">${pickBarView(state.picked)}</div></section>`;
}
