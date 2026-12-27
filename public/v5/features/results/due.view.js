// Results: the "numbers due" slip. One post is open with its boxes; the others lie beside it as small prints. Pure.
import { html } from '../../core/html.js';
import { STRINGS, fmt } from '../../strings/en.js';
import { isHinglish } from '../../../v2/features/stats/best-of.js';
import { boxesFor, readingWords, waitsFor } from './due.model.js';

const R = STRINGS.results;
const T = R.due;
const names = STRINGS.post.platform;
const PRINTS = 3; // the others in sight before "Show all"
const clock = at => new Date(at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
const lang = title => isHinglish(title) ? html` lang="hi-Latn"` : '';
const link = url => /^https?:\/\//.test(url ?? '') ? url : '';

function box(field, state) {
  const error = state.errors.find(e => e.key === field.key)?.message;
  const id = `res-due-${field.key}`;
  return html`<label><span>${field.label}</span><input type="text" name="${field.key}" inputmode="${field.decimal ? 'decimal' : 'numeric'}" autocomplete="off"
    value="${state.draft[field.key] ?? ''}"${state.busy ? html` readonly` : ''}${error ? html` aria-invalid="true" aria-describedby="${id}-err"` : ''}>
    ${error ? html`<small class="res-err" id="${id}-err">${error}</small>` : ''}</label>`;
}

function sheet(item, state) {
  const platform = names[item.platform];
  const { main, more } = boxesFor(item);
  // The folded numbers stay open while they hold something he typed.
  const open = more.some(f => (state.draft[f.key] ?? '') !== '');
  const form = state.errors.find(e => e.key === 'form')?.message;
  const asking = state.asking === item.postId;
  return html`<div class="res-due-sheet">
    <p class="res-due-what"><b${lang(item.title)}>${item.title}</b><span class="res-name res-${item.platform}">${platform}</span><span class="res-due-reading">${readingWords(item.hours)}</span></p>
    ${link(item.url) ? html`<a class="link res-due-open" href="${item.url}" target="_blank" rel="noopener noreferrer">${fmt(T.open, { platform })}</a>` : ''}
    ${state.connected ? html`<button type="button" class="btn y res-due-find" data-due-ask${state.asking ? html` disabled` : ''}${asking ? html` aria-busy="true"` : ''}>${fmt(asking ? T.asking : T.ask, { platform })}</button>` : ''}
    <form data-due-form novalidate>
      <p class="res-due-or">${fmt(state.connected ? T.orType : T.type, { where: T.where[item.platform] })}</p>
      <div class="res-due-row">${main.map(f => box(f, state))}</div>
      <p class="res-note">${fmt(T.needs, { list: waitsFor(item).join(', ') })}</p>
      ${more.length ? html`<details class="res-due-more"${open ? html` open` : ''}><summary>${T.more}</summary><div class="res-due-row">${more.map(f => box(f, state))}</div></details>` : ''}
      ${form ? html`<p class="res-err" role="alert">${form}</p>` : ''}
      <p class="res-note res-due-unsaved" data-due-unsaved${Object.values(state.draft).some(v => v !== '') ? '' : html` hidden`}>${state.typedAt ? fmt(T.typedAt, { time: clock(state.typedAt) }) : T.unsaved}</p>
      <button type="submit" class="btn ${state.connected ? 'k' : 'y'}"${state.busy ? html` disabled aria-busy="true"` : ''}>${state.busy ? T.saving : T.save}</button>
    </form></div>`;
}

const print = item => html`<li><button type="button" data-due-pick="${item.postId}">
  <b${lang(item.title)}>${item.title}</b><small>${names[item.platform]}</small><small>${readingWords(item.hours)}</small></button></li>`;

/**
 * state: { failed, queue, item (the open one), open, draft, errors, connected, busy, asking, showAll }. Nothing due: no slip at all.
 * Until he asks (or came by a link that names a post) it is one line: the form is homework, not the first thing on Results.
 */
export function dueView(state) {
  if (state.failed) return html`<div class="res-due-failed"><p>${T.failed}</p><button type="button" class="btn" data-due-retry>${R.retry}</button></div>`;
  const { queue, item } = state;
  if (!queue.length) return '';
  const title = queue.length === 1 ? T.one : fmt(T.many, { n: queue.length });
  if (!state.open) {
    return html`<section class="res-due closed" aria-labelledby="res-due-title"><h2 id="res-due-title">${title}</h2>
      <button type="button" class="btn" data-due-open>${queue.length === 1 ? T.addOne : T.add}</button></section>`;
  }
  const rest = queue.filter(row => row !== item);
  const shown = state.showAll ? rest : rest.slice(0, PRINTS);
  return html`<section class="res-due" aria-labelledby="res-due-title">
    <h2 id="res-due-title">${title}</h2>
    <div class="res-due-desk">${sheet(item, state)}
      ${rest.length ? html`<div class="res-due-rest"><ul class="res-due-prints" aria-label="${T.list}">${shown.map(print)}</ul>
        ${rest.length > shown.length ? html`<button type="button" class="btn sm" data-due-all>${fmt(T.all, { n: queue.length })}</button>` : ''}</div>` : ''}
    </div></section>`;
}
