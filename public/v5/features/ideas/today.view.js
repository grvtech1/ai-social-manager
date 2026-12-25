// App v5 Ideas, Today: the board of cuttings and its own states (reading, failed, nothing today), and the Undo strip. Pure.
import { html } from '../../core/html.js';
import { fmt } from '../../strings/en.js';
import { IDEAS as W } from '../../strings/en.ideas.js';
import { PART } from './board.model.js';
import { cuttingView } from './cutting.view.js';
import { countText, storyHref, viewHref } from './words.js';

const nothing = (board, ui) => html`<section class="id-none paper"><h2>${W.none.head}</h2><p>${W.none.line}</p></section>
${board.later.length ? html`<section class="id-pile"><h2>${W.laterView.head}</h2><ul>${board.later.slice(0, 3).map((s) => html`<li><a href="${storyHref(s.id)}" data-focus="pile:${s.id}">${s.title}</a></li>`)}</ul>
<a class="link" href="${viewHref('later')}" data-focus="all:later">${W.tabs.later}: ${board.later.length}</a></section>` : ''}
${ui.drafts?.length ? html`<section class="id-pile"><h2>${W.drafts.head}</h2><ul>${ui.drafts.slice(0, 3).map((d) => html`<li><a href="${viewHref('drafts')}" data-focus="pile:${d.id}">${d.idea?.title ?? ''}</a></li>`)}</ul>
<a class="link" href="${viewHref('drafts')}" data-focus="all:drafts">${W.tabs.drafts}: ${ui.drafts.length}</a></section>` : ''}`;

/**
 * The board. `ui` = { making, asking, errors, shown (thin cuttings on screen), drafts }. The "Paste a link" strip is drawn by the route under it
 * (paste.view.js), so a redraw of the board never takes away what he is typing.
 */
export function boardView(board, ui = {}) {
  if (board.empty) return html`<div class="id-board">${nothing(board, ui)}</div>`;
  const shown = ui.shown ?? PART;
  const thin = board.rest.slice(0, shown);
  const more = board.rest.length - thin.length;
  return html`<div class="id-board">${board.weakOnly ? html`<p class="id-note">${W.weakOnly} <a class="link" href="${viewHref('drafts')}">${W.tabs.drafts}</a></p>` : ''}
<div class="id-top${board.second.length ? '' : ' alone'}">${cuttingView(board.lead, ui, 'lead', 0)}
${board.second.length ? html`<div class="id-side">${board.second.map((s, i) => cuttingView(s, ui, 'mid', i + 1))}</div>` : ''}</div>
${thin.length ? html`<section class="id-rest" aria-labelledby="rest-h"><h2 id="rest-h">${W.rest}</h2><ol>${thin.map((s, i) => cuttingView(s, ui, 'thin', i))}</ol>
<p class="id-more">${more > 0 ? html`<button type="button" class="btn sm" data-act="more" data-focus="more">${fmt(W.showMore, { n: Math.min(PART, more) })}</button> ` : ''}<a class="link" href="${viewHref('topics')}" data-focus="all:topics">${fmt(W.allTopics, { n: board.total })}</a></p></section>` : ''}
<p class="id-keys">${W.keys}</p></div>`;
}

export const loadingView = () => html`<div class="id-board" aria-busy="true"><p class="sr" role="status">${W.loading}</p>
<div class="id-top"><div class="cut cut-lead cut-ghost" aria-hidden="true"><i></i><b></b><b></b><i></i><i></i></div>
<div class="id-side">${[1, 2, 3].map((n) => html`<div class="cut cut-mid cut-ghost c${n}" aria-hidden="true"><i></i><b></b><i></i></div>`)}</div></div></div>`;

export function failedView(err) {
  const offline = err?.code === 'offline' || err?.code === 'timeout';
  return html`<section class="id-none paper" role="alert"><p>${offline ? W.offline : fmt(W.failed, { why: `${err?.message ?? ''}`.replace(/\.?$/, '.') })}</p>
<button type="button" class="btn k" data-act="retry" data-focus="retry">${W.retry}</button></section>`;
}

/** `last` = { kind: 'later' | 'drop', title }, or null. */
export function toastView(last) {
  if (!last) return '';
  return html`<div class="id-toast"><span>${fmt(last.kind === 'drop' ? W.dropped : W.keptLater, { title: last.title })}</span> <button type="button" class="btn sm" data-act="undo" data-focus="undo">${W.undo}</button></div>`;
}

export { countText };
