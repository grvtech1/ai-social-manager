// App v5 top bar: the brand, a visible search box (it filters "My videos" by title; Ctrl K jumps to it), the Results and
// Settings links (each marked as the current page on its own route) and the "N things need you" chip that leads to the preflight band.
import { html } from '../core/html.js';
import { icon } from './icons.js';
import { STRINGS } from '../strings/en.js';
import { settings as W } from '../strings/en.settings.js';
import { needsText } from '../features/home/home.model.js';

const T = STRINGS.top;

/** Pure: the bar's markup. */
export const topBarView = ({ needs = 0, search = '' } = {}) => html`<div class="brand"><span class="mark" aria-hidden="true">P</span>${STRINGS.app.name}</div>
<label class="search">${icon('search', { small: true })}<input id="search" type="search" placeholder="${T.search}" aria-label="${T.search}" autocomplete="off" value="${search}"><span class="kbd" aria-hidden="true">${T.searchKey}</span></label>
<div class="tr"><a class="results-link" href="#/results">${STRINGS.results.link}</a><a class="settings-link" href="#/settings">${W.link}</a><span class="setup-link">${needs > 0 ? html`<a class="chip warn needs" href="#preflight">${needsText(needs)}</a>` : ''}</span></div>`;

/**
 * Draws the bar into `el` and wires it: typing calls onSearch(text); Ctrl K focuses the box.
 * Returns { setNeeds(n) } so a page can update the chip without redrawing the box.
 */
export function mountTopBar(el, { onSearch = () => {}, doc = globalThis.document, win = globalThis.window } = {}) {
  el.innerHTML = String(topBarView());
  // A link is the current page on its own route: Results on #/results, Settings on #/settings and any group or field of it.
  const pages = [
    [el.querySelector('.results-link'), (hash) => hash === '#/results'],
    [el.querySelector('.settings-link'), (hash) => /^#\/settings(?:[/?]|$)/.test(hash)],
  ];
  const markCurrent = () => {
    const hash = win.location.hash;
    for (const [link, here] of pages) {
      if (here(hash)) link?.setAttribute?.('aria-current', 'page');
      else link?.removeAttribute?.('aria-current');
    }
  };
  if (win) {
    win.addEventListener('hashchange', markCurrent);
    markCurrent();
  }
  const box = el.querySelector('#search');
  box.addEventListener('input', () => onSearch(box.value));
  doc.addEventListener('keydown', (ev) => {
    if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'k') {
      ev.preventDefault();
      box.focus();
    }
  });
  const tr = el.querySelector('.setup-link');
  return Object.freeze({
    setNeeds(n) {
      tr.innerHTML = n > 0 ? String(html`<a class="chip warn needs" href="#preflight">${needsText(n)}</a>`) : '';
    },
  });
}
