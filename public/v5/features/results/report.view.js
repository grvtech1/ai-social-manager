// Results: the weekly report as a page of paper, the other weeks under it. Pure.
import { html } from '../../core/html.js';
import { STRINGS, fmt } from '../../strings/en.js';
import { isHinglish } from '../../../v2/features/stats/best-of.js';
import { dayWords } from './report.model.js';

const R = STRINGS.results;
const T = R.report;
const lang = title => isHinglish(title) ? html` lang="hi-Latn"` : '';
const weekWords = week => fmt(T.week, { from: dayWords(week.period_start), to: dayWords(week.period_end) });
const make = () => html`<a class="btn res-make" href="#/settings/operations?field=jobs">${T.make}</a>`;

const part = section => html`<h4>${section.title}</h4><ul>${section.items.map(item => html`<li>${item}</li>`)}</ul>`;

function page(week, report, videos) {
  return html`<article class="res-page"><h3 tabindex="-1" data-report-title>${weekWords(week)}</h3>
    ${report ? html`${report.intro.map(line => html`<p class="res-page-intro">${line}</p>`)}
      ${report.main.map(part)}
      ${report.rest.length ? html`<details><summary>${T.more}</summary>${report.rest.map(part)}</details>` : ''}
      ${videos.length ? html`<h4>${T.videos}</h4><ul class="res-page-videos">${videos.map(v => html`<li><a class="link" href="#/post/${encodeURIComponent(v.contentId)}"${lang(v.title)}>${v.title}</a></li>`)}</ul>` : ''}`
      : html`<p class="res-err">${T.broken}</p>`}</article>`;
}

/** The closed line's answer: the newest week, or that there is none. */
export function reportAnswer({ status, weeks }) {
  if (status === 'loading') return '';
  if (status === 'failed') return R.unreadShort;
  return weeks.length ? weekWords(weeks[0]) : R.noneYet;
}

/** state: { status: 'loading' | 'failed' | 'ready', weeks, week (the open one), report (parsed, or null when broken), videos } */
export function reportView(state) {
  const { status, weeks, week, report, videos } = state;
  const others = status === 'ready' && week ? weeks.filter(w => w.id !== week.id) : [];
  const content = status === 'loading' ? html`<p class="res-note" role="status">${T.loading}</p>`
    : status === 'failed' ? html`<p class="res-err" role="alert">${T.failed}</p><button type="button" class="btn" data-report-retry>${R.retry}</button>`
      : !week ? html`<p>${T.none}</p>${make()}`
        : html`<div class="res-report-desk">${page(week, report, videos)}
          <div class="res-report-side">${make()}
            ${others.length ? html`<h3 class="res-weeks-title">${T.older}</h3><ul class="res-weeks">${others.map(w => html`<li><button type="button" data-week="${w.id}">${weekWords(w)}</button></li>`)}</ul>` : ''}</div></div>`;
  return html`<section class="res-report" aria-labelledby="res-report-title"><h2 id="res-report-title">${T.title}</h2>${content}</section>`;
}
