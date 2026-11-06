// R4-V2 P3-B1: the four states of a data panel: loading (skeleton), empty, error, offline.
// Loading marks its container aria-busy and says "Loading" to a screen reader; the skeleton shapes are hidden from it.
// An error is plain markup with ONE retry button: the page also calls announceError(), which writes the assertive region
// (X9: only two live regions exist, so the error box itself has no role=alert).
import { html } from '../core/dom.js';
import { announce } from '../core/a11y.js';
import { button, icon, oneOf, fmt } from './button.js';

const SHAPES = Object.freeze(['list', 'card', 'page']);
const TEXT = Object.freeze({ loading: 'Loading…', retry: 'Try again', offline: 'You are offline.', shownAt: 'Showing what was loaded at {time}.', shownEarlier: 'Showing what was loaded earlier.' });
const LIST_ROWS = 4;

const lines = () => html`<span class="sk sk-line sk-w80"></span><span class="sk sk-line sk-w60"></span>`;
const SKELETON = Object.freeze({
  list: () => Array.from({ length: LIST_ROWS }, () => html`<div class="sk-row"><span class="sk sk-thumb"></span><div>${lines()}</div></div>`),
  card: () => html`<span class="sk sk-poster"></span>${lines()}<span class="sk sk-btn"></span>`,
  page: () => html`<span class="sk sk-title"></span><span class="sk sk-line sk-w40"></span>${lines()}`,
});

/** loading({ shape: 'list'|'card'|'page' }) */
export function loading({ shape } = {}) {
  const s = oneOf(shape, SHAPES, 'page');
  return html`<div class="sk-wrap" data-shape="${s}" aria-busy="true"><span class="u-sr-only">${TEXT.loading}</span><div aria-hidden="true">${SKELETON[s]()}</div></div>`;
}

/** empty({ title, body, action?: button props }) */
export function empty({ title, body, action } = {}) {
  return html`<div class="pp-empty"><span class="disc">${icon('film')}</span><p class="empty-title">${title}</p><p>${body}</p>${action ? button(action) : ''}</div>`;
}

/** error({ what, retryAction? }): `what` is one sentence that says what failed and what to do. */
export function error({ what, retryAction } = {}) {
  return html`<div class="errbox">${icon('alert')}<p class="errbox-what">${what}</p>${retryAction ? html`<div class="errbox-act">${button({ label: TEXT.retry, icon: 'refresh', action: retryAction })}</div>` : ''}</div>`;
}

/** Says the error to a screen reader through the assertive region (it stays until dismissed on screen). */
export function announceError(what, say = announce) {
  say('assertive', what);
}

/** offlineBanner({ since? }): a note above the page; `since` is the time text of the data on screen. */
export function offlineBanner({ since } = {}) {
  return html`<div class="offline" role="note">${icon('offline')}<span><strong>${TEXT.offline}</strong> <span>${since ? fmt(TEXT.shownAt, { time: since }) : TEXT.shownEarlier}</span></span></div>`;
}
