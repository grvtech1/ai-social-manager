// App v5: the inside of the sheet with today's brief. Pure: state in, markup out (every value is escaped).
import { html } from '../core/html.js';
import { fmt } from '../strings/en.js';
import { brief as T } from '../strings/en.brief.js';

const dayWords = (date) => {
  const d = new Date(`${date}T00:00:00Z`);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
};

const pointView = (p) => html`<li><h3>${p.title}</h3>${p.lines.map((line) => html`<p>${line}</p>`)}${p.href ? html`<a class="tlink" href="${p.href}">${T.open[p.go]}</a>` : ''}</li>`;

function bodyView({ busy, error, model }) {
  if (busy) return html`<p class="brief-state" role="status">${T.reading}</p>`;
  if (error) return html`<div class="brief-state" role="alert"><p>${T.unread}</p><button type="button" class="btn" data-brief-again>${T.again}</button></div>`;
  const missing = model.failed ? html`<p class="brief-state">${fmt(model.failed === 1 ? T.failedOne : T.failedMany, { n: model.failed })}</p>` : '';
  const none = !model.points.length && !model.failed ? html`<p class="brief-state">${T.none}</p>` : '';
  return html`<ul>${model.points.map(pointView)}</ul>${none}${missing}`;
}

/** state = { busy } | { error } | { model }. */
export function briefView(state) {
  const day = state.model ? dayWords(state.model.date) : '';
  return html`<div class="brief-head"><h2 id="brief-h">${day ? fmt(T.title, { day }) : T.name}</h2><button type="button" class="btn" data-brief-close autofocus>${T.close}</button></div>${bodyView(state)}`;
}
