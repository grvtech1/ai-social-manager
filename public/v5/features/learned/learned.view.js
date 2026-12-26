// What the app learned: the page's frame (one slot per part) and what a part shows while it reads or when it cannot. Pure html.
import { html } from '../../core/html.js';
import { LEARN as L } from '../../strings/en.learned.js';
import { fill } from './age.js';

export const BOOKS = Object.freeze([['lead', 'why', 'speak', 'tries', 'rules', 'diary', 'judges', 'steer'], ['outside', 'bring']]);

export function pageView(books = BOOKS) {
  return html`<div class="wrap learned">
    <a class="tlink" href="#/results">${L.back}</a>
    <h1>${L.title}</h1>
    ${books.map((parts) => html`<div class="learn-book">${parts.map((name) => html`<section data-part="${name}" tabindex="-1">${name === 'lead' ? html`<p>${L.loading}</p>` : ''}</section>`)}</div>`)}
    <p class="learn-said" role="status" data-said></p></div>`;
}

export const partError = (why, part) => html`<p class="learn-error" role="alert">${fill(L.loadFailed, { why })}</p>
  <button type="button" class="btn" data-act="retry" data-id="${part}" data-retry>${L.retry}</button>`;
