// Results: two posts side by side at the same age. The shell is drawn once; the body is drawn again for each age, answer or saved number.
import { html } from '../../core/html.js';
import { STRINGS, fmt } from '../../strings/en.js';
import { isHinglish } from '../../../v2/features/stats/best-of.js';
import { MIN_SAMPLE, MIN_VIEWS } from './results.model.js';
import { atAge, CHECK_INS } from './compare.model.js';
import { entryPlan } from './compare.entry.js';
import { addNumbersView, draftKey } from './compare.entry.view.js';

const R = STRINGS.results;
const T = R.same;
const names = STRINGS.post.platform;
const number = n => n.toLocaleString('en-IN', { maximumFractionDigits: 1 });
const day = at => at ? new Date(at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '';
const lang = title => isHinglish(title) ? html` lang="hi-Latn"` : '';
const ageText = hours => hours < 72 ? fmt(T.ageHours, { n: number(hours) }) : fmt(T.ageDays, { n: number(hours / 24) });

export function compareShell() {
  return html`<div class="res-compare"><div class="res-heading"><h3 id="res-compare-title" tabindex="-1">${R.all.compareTitle}</h3>
      <button type="button" class="btn" data-compare-close>${R.all.close}</button></div>
    <div id="res-compare-body"></div></div>`;
}

function cell(row, who) {
  const side = row[who];
  if (side.kind === 'young') return html`<td class="res-none">${fmt(T.young, { age: T.ages[row.hours] })}</td>`;
  if (side.kind === 'none') return html`<td class="res-none">${T.noReading}</td>`;
  const value = side.value / row.divisor;
  const shown = row.unit === 'count' ? number(value) : fmt(R[row.unit], { n: number(value) });
  const notes = [side.off ? fmt(T.readAt, { age: ageText(side.ageHours) }) : '', side.typed ? T.typed : ''].filter(Boolean).join(' · ');
  return html`<td><strong>${shown}</strong>${row.ahead === who ? html` <span class="res-ahead">${R.all.ahead}</span>` : ''}${notes ? html`<small>${notes}</small>` : ''}</td>`;
}

function head(post, audience) {
  const { title } = post;
  return html`<th scope="col"><span class="res-title" title="${title}"${lang(title)}>${title}</span>${audience ? html`<small>${T.audience[audience]}</small>` : ''}<small>${fmt(T.posted, { day: day(post.publishedAt) })}</small></th>`;
}

function tableView(table) {
  const [a, b] = table.posts;
  const rows = table.rows.map(r => ({ ...r, hours: table.hours }));
  return html`<table class="res-table"><caption class="res-name res-${table.platform}">${fmt(T.caption, { platform: names[table.platform], age: T.ages[table.hours] })}</caption>
    <thead><tr><th scope="col">${R.all.number}</th>${head(a, table.audiences[0])}${head(b, table.audiences[1])}</tr></thead>
    <tbody>${rows.map(r => html`<tr><th scope="row">${R.same.metrics[r.key]}</th>${cell(r, 'a')}${cell(r, 'b')}</tr>`)}</tbody></table>`;
}

function notes(table) {
  return html`${table.rows.some(r => r.key === 'shownInFeed') ? html`<p class="res-note">${T.shownHelp}</p>` : ''}
    ${table.trialInPair ? html`<p class="res-note">${T.trialNote}</p>` : ''}
    ${table.fewBy.map(by => html`<p class="res-note">${fmt(T.tooFew[by], { n: MIN_VIEWS })}</p>`)}
    ${table.standIns.map(by => html`<p class="res-note">${T.standIn[by]}</p>`)}
    ${table.unknownSize ? html`<p class="res-note">${T.unknownSize}</p>` : ''}
    ${table.lengthNote ? html`<p class="res-note">${T.lengthNote}</p>` : ''}
    ${table.mixedAge ? html`<p class="res-note">${T.mixedAge}</p>` : ''}`;
}

function folds(table, { drafts, now }) {
  const plans = table.posts.map((post, i) => ({ post, side: 'ab'[i], plan: entryPlan(post, table.hours, table.readings[i], now) })).filter(p => p.plan);
  return plans.length ? html`<div class="res-adds">${plans.map(({ post, side, plan }) => addNumbersView(plan, { side, title: post.title, draft: drafts[draftKey(plan)] }))}</div>` : '';
}

function platformView(table, state) {
  return html`<section class="res-same">${table.anyReading ? html`${tableView(table)}${notes(table)}`
    : html`<h4 class="res-name res-${table.platform}">${names[table.platform]}</h4><p>${table.posts.every(p => !p.availableHours.includes(table.hours)) ? fmt(T.bothYoung, { age: T.ages[table.hours] }) : fmt(T.noneAtAge, { age: T.ages[table.hours] })}</p>`}
    ${folds(table, state)}</section>`;
}

function agePicker(hours) {
  return html`<div class="res-switch" role="group" aria-label="${T.ageLabel}">${CHECK_INS.map(h =>
    html`<button type="button" aria-pressed="${String(h === hours)}" data-hours="${h}">${T.ages[h]}</button>`)}</div>`;
}

function reasons({ results, unsupported, titles, missing = [] }) {
  return html`${missing.map(platform => html`<p class="res-note">${fmt(T.partial, { platform: names[platform] })}</p>`)}${missing.length ? html`<button type="button" class="btn" data-compare-retry>${T.retry}</button>` : ''}${results.length ? '' : html`<p>${titles.map((t, i) => html`${i ? ' · ' : ''}<b${lang(t)}>${t}</b>`)}</p>`}${unsupported.includes('facebook') ? html`<p class="res-note">${T.facebook}</p>` : ''}
    ${!results.length && !unsupported.length ? html`<p>${R.all.noShared}</p>` : ''}`;
}

function noticeView(notice) {
  if (!notice) return '';
  return html`<p id="res-compare-notice" class="res-notice${notice.kind === 'ok' ? '' : ' res-err'}" role="status" tabindex="-1">${notice.text}</p>
    ${notice.kind === 'retry' ? html`<button type="button" class="btn" data-compare-retry>${T.retry}</button>` : ''}`;
}

/** What goes in #res-compare-body for the state of the page: { phase, results: [{ platform, data }], unsupported, hours, drafts, notice, now }. */
export function compareBody(state) {
  if (state.phase === 'loading') return html`<p class="res-note" role="status">${T.loading}</p>`;
  if (state.phase === 'failed') return html`<p role="status">${T.failed}</p><button type="button" class="btn" data-compare-retry>${T.retry}</button>`;
  const tables = state.results.map(r => atAge(r.data, state.hours, state.lengths?.[r.platform] ?? r.lengths));
  return html`${state.results.length ? html`<p class="res-note">${T.intro}</p>${agePicker(state.hours)}` : ''}
    ${noticeView(state.notice)}${reasons(state)}${tables.map(t => platformView(t, state))}
    ${state.results.length ? html`<p class="res-caution">${fmt(T.sample, { n: MIN_SAMPLE })}</p>` : ''}`;
}
