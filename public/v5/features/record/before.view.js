// The slip "Before you record" and the button for the printed sheet. Pure. No style attributes.
import { fmt } from '../../strings/en.js';
import { BEFORE } from '../../strings/en.record-before.js';
import { html } from '../../core/html.js';

const item = (id) => (row) => html`<li><p><b>${row.what}</b> ${row.text}</p>${row.quote ? html`<p class="rec-before-quote">${row.quote}${row.more ? ` ${row.more}` : ''}</p>` : ''}
<a href="#/script/${encodeURIComponent(id)}" aria-label="${fmt(BEFORE.changeLabel, { what: row.what })}">${BEFORE.change}</a></li>`;

function slip(id, model) {
  if (!model) return '';
  if (!model.items.length) return html`<p class="rec-before-ok">${BEFORE.nothing}</p>`;
  return html`<section class="rec-before-slip" aria-labelledby="rec-before-h"><h2 id="rec-before-h">${BEFORE.title}</h2><ol>${model.items.map(item(id))}</ol></section>`;
}

/** model: see beforeModel (null = say nothing). first: no take of this video yet. sheet: 'ready' | 'failed' | 'reading'. */
export function beforeView({ id, model, first, sheet }) {
  const print = sheet === 'failed'
    ? html`<p class="rec-before-nosheet" role="alert">${BEFORE.noSheet} <button type="button" class="btn sm" data-before="retry">${BEFORE.retry}</button></p>`
    : sheet === 'ready' ? html`<button type="button" class="btn sm rec-print" data-before="print">${BEFORE.print}</button>` : '';
  return String(html`${first ? slip(id, model) : ''}${print}`);
}
