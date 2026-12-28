// App v5 Home: the side column as markup: what the app is working on and the last 7 days. Pure; no style attributes.
import { html } from '../../core/html.js';
import { fmt } from '../../strings/en.js';
import { home as W } from '../../strings/en.home.js';
import { lastDays } from './side.model.js';

const number = (n) => n.toLocaleString('en-IN');
const many = (n, forms) => fmt(n === 1 ? forms.one : forms.many, { n });
const langOf = (x) => (x.lang ? html` lang="${x.lang}"` : '');

/** rows = workingOn(...); note = why the work waits (background work paused or not running), or ''; offline = the app does not answer now; said = the video the card speaks of already. */
export function workingView(rows, note = '', { offline = false, said: told = '' } = {}) {
  const said = (r) => html`<b${langOf(r)}>${r.id ? r.title : W.working.shared[r.what] ?? W.working.shared.other}</b><span>${r.says && r.id !== told ? r.says : W.working[r.doing]}</span>`;
  const list = rows.length
    ? html`<ul class="work">${rows.map((r) => html`<li>${r.id ? html`<a href="#/review/${encodeURIComponent(r.id)}" data-focus="work:${r.id}">${said(r)}</a>` : said(r)}</li>`)}</ul>`
    : offline ? html`<p class="hquiet">${W.working.unknown}</p>` : '';
  if (!list && !note) return ''; // nothing runs and nothing is wrong: no sheet that only says so
  return html`<section class="sbox"><h2>${W.working.title}</h2>${list}${note ? html`<p class="hquiet">${note}</p>` : ''}</section>`;
}

function numbersBody(numbers, now) {
  if (!numbers) return html`<p class="hquiet" role="status">${W.last.loading}</p>`;
  if (numbers.failed) return html`<p class="hquiet">${W.last.failed}</p>`;
  const d = lastDays(numbers.summary.posts, now);
  if (!d.posts) return html`<p class="hquiet">${W.last.none}</p>`;
  if (!d.measured) return html`<p class="hquiet">${W.last.noNumbers}</p>`;
  const best = d.best ? html`<p>${W.last.best} <b>${d.best.title}</b>, ${fmt(W.last.bestViews, { n: number(d.best.views) })}</p>` : '';
  const missing = d.posts - d.measured;
  return html`<p><b class="bignum">${number(d.views)}</b> ${many(d.measured, W.last.views)}</p>${best}${missing ? html`<p class="hquiet">${many(missing, W.last.missing)}</p>` : ''}`;
}

/** numbers = undefined (loading) | { failed: true } | { summary }; now = when they were loaded. */
export const lastDaysView = (numbers, now) => html`<section class="sbox"><h2>${W.last.title}</h2>${numbersBody(numbers, now)}</section>`;
