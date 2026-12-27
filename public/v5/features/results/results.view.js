import { html } from '../../core/html.js';
import { STRINGS, fmt } from '../../strings/en.js';
import { PLATFORMS, WEEK_DAYS } from '../../../v2/features/stats/best-of.js';
import { outcomeRow, postsPerWeek, weekOf } from './results.model.js';
import { hookResultsView } from './hooks.view.js';
import { nextStep } from './next.model.js';
import { nextView } from './next.view.js';
import { allVideos, PAGE } from './all.model.js';
import { allSection } from './all.view.js';
import { LEARN } from '../../strings/en.learned.js';
import { defaultPick } from './draw.model.js';
import { drawSection } from './draw.view.js';
import { groupsSection } from './groups.view.js';
import { askedSection } from './asked.view.js';
import { costSection } from './cost.view.js';

const T = STRINGS.results;
const names = STRINGS.post.platform;
const number = n => n.toLocaleString('en-IN', { maximumFractionDigits: 2 });
const videos = n => n === 1 ? T.video : fmt(T.videos, { n });
const age = days => days === 0 ? T.today : days === 1 ? T.yesterday : fmt(T.ago, { n: days });
const cadence = n => n === 0 ? T.rare : n === 1 ? T.one : fmt(T.many, { n });

// Choose by posts, including videos without a reading. weekOf.n counts measured videos only.
export function defaultPlatform(rows, now) {
  const totals = PLATFORMS.map(platform => postsPerWeek(rows.filter(p => p.platform === platform), now, 1));
  return PLATFORMS[totals.indexOf(Math.max(...totals))];
}

function heading(platform) {
  return html`<h3 class="res-name res-${platform}">${names[platform]}</h3>`;
}

function rankList(side, rows, reason) {
  return html`<div class="res-${side}"><h3>${T[side]}</h3>
    ${reason ? html`<p class="res-note">${T.rankReasons[reason]}</p>` : html`<ol>${rows.map(r => html`<li>
      <span><b${r.lang ? html` lang="${r.lang}"` : ''}>${r.title}</b><small>${age(r.days)}</small></span>
      <strong>${number(r.views)}</strong></li>`)}</ol>`}</div>`;
}

export function ranksView(rows, now, selected) {
  const week = weekOf(rows, now, selected);
  return html`${rankList('best', week.best, week.reason)}${rankList('worst', week.worst, week.worstReason)}`;
}

function weekView(rows, now, selected) {
  return html`<section class="res-week"><div class="res-heading">
    <div><h2>${T.week}</h2><p class="res-note">${T.soFar}</p></div>
    <div class="res-switch" role="group" aria-label="${T.platform}">${PLATFORMS.map(p => html`
      <button type="button" aria-pressed="${String(p === selected)}" aria-controls="res-ranks" data-platform="${p}">${names[p]}</button>`)}</div></div>
    <div id="res-ranks" class="res-ranks" aria-live="polite">${ranksView(rows, now, selected)}</div></section>`;
}

function metric(label, result, unit = '', css = '') {
  const { n, value, reason } = result;
  const shown = reason ? T.reasons[reason] : unit ? fmt(unit, { n: number(value) }) : number(value);
  return html`<div class="${css}"><dt>${label}</dt><dd><strong>${shown}</strong>
    ${n ? html`<small>${videos(n)}</small>` : ''}</dd></div>`;
}

function outcome(platform, row) {
  const { views, n } = row;
  const individual = views.values?.length > 0;
  const value = individual ? views.values.map(number).join(', ') : null;
  return html`<div class="res-platform">
    <div class="res-heading">${heading(platform)}<b>${videos(n)}</b></div>
    <dl>${individual ? html`<div><dt>${T.views}</dt><dd><strong>${value}</strong><small>${videos(views.n)}</small></dd></div>`
      : metric(T.median, { ...views, value: views.median })}
    ${row.skipRate ? html`${metric(T.skipRate, row.skipRate, T.percent)}${metric(T.watch, row.watchSeconds, T.seconds)}` : ''}
    ${metric(T.followers, row.followersPer1000, '', 'res-followers')}</dl></div>`;
}

/** The outcome row of the last weeks, per platform (also shown under the Home board, W3.2 S5). */
export function outcomesView(rows, now) {
  const { days, platforms } = outcomeRow(rows, now);
  return html`<section class="res-outcomes"><h2>${fmt(T.period, { n: days / WEEK_DAYS })}</h2>
      <div class="res-grid">${PLATFORMS.map(p => outcome(p, platforms[p]))}</div></section>`;
}

function sections(summary, now, selected) {
  const { posts: rows } = summary;
  return html`<div id="res-due"><p class="res-said" role="status" tabindex="-1" data-said></p><div data-body></div></div>
    ${nextView(nextStep(rows))}
    ${drawSection(rows, summary.viewsByPlatform, now)}
    ${groupsSection(rows, defaultPick(rows))}
    ${askedSection(summary.audienceQuestions)}
    ${allSection(allVideos(rows), { shown: PAGE, picked: [] })}
    <div id="res-report"></div>
    ${costSection()}
    <details class="res-more"><summary><b>${T.moreNumbers}</b><small>${T.moreNumbersNote}</small></summary>
    <p class="res-intro">${cadence(postsPerWeek(rows, now))}</p>
    ${weekView(rows, now, selected ?? defaultPlatform(rows, now))}
    ${outcomesView(rows, now)}
    ${hookResultsView(summary.outcomes)}</details>`;
}

export function resultsView({ summary, failed }, now, selected) {
  const content = failed ? html`<div class="res-state" role="alert"><p>${T.failed}</p>
    <button type="button" class="btn y" data-retry>${T.retry}</button></div>`
    : !summary ? html`<p role="status" class="res-note">${T.loading}</p>`
      : !summary.posts.length ? html`<div class="res-state"><h2>${T.empty}</h2><p>${T.afterFirst}</p></div>`
        : sections(summary, now, selected);
  const learned = summary || failed ? html`<p class="res-learned"><a class="btn" href="#/learned">${LEARN.link}</a><small>${LEARN.linkNote}</small></p>` : '';
  return html`<div class="wrap results"><h1>${T.title}</h1>${content}${learned}</div>`;
}
