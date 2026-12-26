// Results: every video in one list; two of them are compared at the same age (compare.view.js).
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
    ${platforms.youtube ? html`<button type="button" class="res-where-btn" data-where="${contentId}" aria-expanded="false">${R.where.button}<span class="sr"${lang(title)}> ${title}</span></button>` : ''}
    <dl>${PLATFORMS.filter(p => platforms[p]).map(p => html`<div><dt class="res-name res-${p}">${names[p]}</dt>
      <dd>${platforms[p].views === null ? R.reasons.no_number : number(platforms[p].views)}</dd></div>`)}</dl>
    <label class="res-pick"><input type="checkbox" data-pick="${contentId}"${on ? html` checked` : ''}${closed ? html` disabled` : ''}>
      ${T.pick}<span class="sr"${lang(title)}> ${title}</span></label>
    ${platforms.youtube ? html`<div class="res-where-slot" data-where-slot="${contentId}"></div>` : ''}</li>`;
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

/** The whole block. The list, the bar and the comparison are redrawn on their own (all.page.js). */
export function allSection(rows, state) {
  return html`<section class="res-all" aria-labelledby="res-all-title">
    <h2 id="res-all-title" tabindex="-1">${T.title}</h2><p class="res-note">${T.note}</p>
    <div id="res-compare"></div>
    <div id="res-list">${allView(rows, state)}</div>
    <div id="res-pick-bar" class="res-pick-bar" role="status">${pickBarView(state.picked)}</div></section>`;
}
