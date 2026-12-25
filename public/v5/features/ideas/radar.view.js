// App v5 Ideas, what is moving outside: Trending (searches and news in India) and Other channels. Pure.
import { html } from '../../core/html.js';
import { fmt } from '../../strings/en.js';
import { IDEAS as W } from '../../strings/en.ideas.js';
import { ageText, whenText } from './words.js';

const T = W.trending;
const C = W.channels;
const n = (v) => Number(v).toLocaleString('en-IN');
const out = (url, label, focus) => (url ? html`<a class="link" href="${url}" target="_blank" rel="noopener noreferrer" data-focus="${focus}">${label}</a>` : '');

const useButton = (r, ui) => {
  const title = r.title.slice(0, 120);
  const done = ui.used?.has(title);
  return html`<button type="button" class="btn sm" data-act="topic" data-title="${title}" data-focus="t-use:${r.key}"${done ? html` aria-disabled="true"` : ''}>${done ? T.usedMark : T.use}</button>`;
};

const rowActs = (r, ui) => {
  if (r.topicId) {
    const busy = ui.making === r.topicId;
    return html`<button type="button" class="btn sm" data-act="make" data-id="${r.topicId}" data-focus="t-make:${r.key}"${busy ? html` aria-busy="true" aria-disabled="true"` : ''}>${busy ? W.making : T.make}</button>
<button type="button" class="btn sm quiet" data-act="picture" data-id="${r.topicId}" data-focus="t-pic:${r.key}"${ui.picture === r.topicId ? html` aria-busy="true" aria-disabled="true"` : ''}>${T.picture}</button>`;
  }
  if (r.url && r.key.startsWith('y')) return useButton(r, ui);
  if (r.url) return html`<button type="button" class="btn sm" data-act="readnews" data-url="${r.url}" data-focus="t-read:${r.key}">${T.readFirst}</button>`;
  return useButton(r, ui);
};

const trendRow = (r, ui) => html`<li class="slip"><h4 class="cut-h">${r.title}</h4>
<p class="thin-meta">${r.source ? html`<span>${r.source}</span>` : ''}${r.searches ? html` <span>${fmt(T.searches, { n: r.searches })}</span>` : ''}${r.sites > 1 ? html` <span>${fmt(T.sites, { n: r.sites })}</span>` : ''}${r.views ? html` <span>${fmt(T.views, { n: n(r.views) })}</span>` : ''}${r.ageHours === null ? '' : html` <span>${ageText(r.ageHours)}</span>`}</p>
${r.newsTitle ? html`<p class="muted">${r.newsTitle}</p>` : ''}
<div class="cut-acts">${rowActs(r, ui)} ${out(r.url, T.open, `t-open:${r.key}`)}</div>${ui.errors?.[r.topicId] ? html`<p class="cut-error" role="alert">${ui.errors[r.topicId]}</p>` : ''}</li>`;

const column = (title, part, ui, noKey) => html`<section class="trend-col"><h3>${title}</h3>
${part.skipped ? html`<p class="id-empty">${noKey ?? part.skipped}</p>` : part.failed ? html`<p class="cut-error">${fmt(T.partFailed, { why: part.failed })}</p>`
    : part.rows.length ? html`<ul class="slips">${part.rows.map((r) => trendRow(r, ui))}</ul>` : html`<p class="id-empty">${T.empty}</p>`}</section>`;

/** `data` = trendingRows() or null while it loads; `ui` = { looking, say, bad, making, picture, errors, now }. */
export function trendingView(data, ui = {}) {
  const read = !data ? '' : data.fetchedAt ? fmt(T.read, { when: whenText(data.fetchedAt, ui.now) }) : T.never;
  return html`<section class="id-list" aria-labelledby="view-h"><div class="list-head"><h2 id="view-h">${T.head}</h2>
<p class="list-acts"><button type="button" class="btn k" data-act="look" data-focus="look"${ui.looking ? html` aria-busy="true" aria-disabled="true"` : ''}>${T.look}</button></p></div>
<p class="muted">${read}</p>${ui.looking ? html`<p class="paste-say" role="status">${T.looking}</p>` : ui.say ? html`<p class="paste-say${ui.bad ? ' bad' : ''}" role="${ui.bad ? 'alert' : 'status'}">${ui.say}</p>` : ''}
${!data ? html`<p class="id-empty" role="status">${W.loading}</p>` : html`<div class="trend">${column(T.google, data.google, ui)}${column(T.news, data.news, ui)}${column(T.youtube, data.youtube, ui, T.noKey)}</div>`}</section>`;
}

/** `data` = { rows, channels, keyConfigured } or null; `ui` = { looking, say, bad, used: Set }. */
export function channelsView(data, ui = {}) {
  const can = Boolean(data?.keyConfigured);
  const empty = !data?.channels?.length ? C.noChannels : C.empty;
  return html`<section class="id-list" aria-labelledby="view-h"><div class="list-head"><h2 id="view-h">${C.head}</h2>
<p class="list-acts"><button type="button" class="btn k" data-act="look" data-focus="look"${!can ? html` disabled` : ui.looking ? html` aria-busy="true" aria-disabled="true"` : ''}>${C.look}</button></p></div>
${data && !can ? html`<p class="id-note">${C.noKey}</p>` : ''}${ui.say ? html`<p class="paste-say${ui.bad ? ' bad' : ''}" role="${ui.bad ? 'alert' : 'status'}">${ui.say}</p>` : ''}
<p class="muted">${C.note}</p>
${!data ? html`<p class="id-empty" role="status">${W.loading}</p>` : data.rows.length ? html`<ul class="slips">${data.rows.map((v) => html`<li class="slip"><h3 class="cut-h">${v.title}</h3>
<p class="thin-meta"><span>${v.channel}</span> ${v.ageHours === null ? '' : html`<span>${ageText(v.ageHours)}</span>`} <span>${v.perHour >= 1 ? fmt(C.perHour, { n: n(v.perHour) }) : C.perHourSlow}</span>${v.above ? html` <span class="above">${C.above}</span>` : ''}</p>
<div class="cut-acts"><button type="button" class="btn sm" data-act="use" data-id="${v.id}" data-focus="use:${v.id}"${ui.used?.has(v.id) ? html` aria-disabled="true"` : ''}>${C.use}</button> ${out(v.url, C.open, `open:${v.id}`)}</div></li>`)}</ul>` : html`<p class="id-empty">${empty}${!data.channels.length ? html` <a class="link" href="#/settings" data-focus="settings">${C.settings}</a>` : ''}</p>`}</section>`;
}
