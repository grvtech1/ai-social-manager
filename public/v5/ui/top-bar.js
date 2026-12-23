// App v5 top bar: the brand, the four places (Home, Videos, Results, Settings; each marked as the current page on its own route), the
// "N things need you" chip that leads to the setup list on Home, and the search box (it filters My videos by title; Ctrl K jumps to it).
import { parseHash } from '../../v2/core/route-parse.js';
import { html } from '../core/html.js';
import { icon } from './icons.js';
import { STRINGS } from '../strings/en.js';
import { home as W } from '../strings/en.home.js';
import { needsText } from '../features/home/home.model.js';

const T = STRINGS.top;
const PAGES = Object.freeze(['home', 'videos', 'results', 'settings']);
const needsChip = (n) => (n > 0 ? html`<a class="chip warn needs" href="#preflight">${needsText(n)}</a>` : '');

/** Pure: the bar's markup. */
export const topBarView = ({ needs = 0, search = '' } = {}) => html`<div class="brand"><span class="mark" aria-hidden="true">P</span><span class="bw">${STRINGS.app.name}</span></div>
<nav class="nav" aria-label="${W.nav.label}">${PAGES.map((p) => html`<a class="${p}-link" href="#/${p}">${W.nav[p]}</a>`)}</nav>
<span class="setup-link">${needsChip(needs)}</span>
<label class="search">${icon('search')}<input id="search" type="search" placeholder="${T.search}" aria-label="${T.search}" autocomplete="off" value="${search}"><span class="kbd" aria-hidden="true">${T.searchKey}</span></label>`;

/**
 * Draws the bar into `el` and wires it: typing calls onSearch(text), Enter calls onSearch(text, { enter: true }); Ctrl K focuses the box.
 * Returns { setNeeds(n) } so a page can update the chip without redrawing the box.
 */
export function mountTopBar(el, { onSearch = () => {}, doc = globalThis.document, win = globalThis.window } = {}) {
  el.innerHTML = String(topBarView());
  const links = PAGES.map((page) => [page, el.querySelector(`.${page}-link`)]);
  const markCurrent = () => {
    const route = parseHash(win.location.hash);
    if (!route) return; // a plain fragment (the skip link) stays on the same page
    for (const [page, link] of links) {
      if ((route.name || 'home') === page) link?.setAttribute?.('aria-current', 'page');
      else link?.removeAttribute?.('aria-current');
    }
  };
  if (win) {
    win.addEventListener('hashchange', markCurrent);
    markCurrent();
  }
  const box = el.querySelector('#search');
  box.addEventListener('input', () => onSearch(box.value));
  box.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') onSearch(box.value, { enter: true }); });
  doc.addEventListener('keydown', (ev) => {
    if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'k') {
      ev.preventDefault();
      box.focus();
    }
  });
  const slot = el.querySelector('.setup-link');
  return Object.freeze({
    setNeeds(n) { slot.innerHTML = String(needsChip(n)); },
  });
}
