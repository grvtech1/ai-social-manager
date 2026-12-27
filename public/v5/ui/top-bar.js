// App v5 top bar: the brand, the four places (Home, Videos, Results, Settings; each marked as the current page on its own route), the
// "Setup: N to do" chip that opens the setup list on Home (the only place that says it; strong when a row blocks making videos), and the search box (it filters My videos by title; Ctrl K jumps to it).
import { parseHash } from '../../v2/core/route-parse.js';
import { html } from '../core/html.js';
import { icon } from './icons.js';
import { STRINGS, fmt } from '../strings/en.js';
import { home as W } from '../strings/en.home.js';
import { needsText } from '../features/home/home.model.js';

const T = STRINGS.top;
const [AI, ...NAME] = STRINGS.app.name.split(' '); // his logo: "AI" on a yellow tile, then the name
const PAGES = Object.freeze(['home', 'videos', 'results', 'settings']);
const H = STRINGS.home;
const OF_VIDEOS = Object.freeze(['script', 'make', 'edit', 'review', 'post', 'pictures', 'captions']); // the screens that make one video, and Picture posts, belong to My videos
const OF_RESULTS = Object.freeze(['comments', 'learned']); // Comments opens from Home's line and from Results, and belongs to Results
const OF_HOME = Object.freeze(['calendar', 'ideas', 'files']); // Calendar, Ideas and Your files open from Home, so Home stays the marked place (the bar keeps four places)
/** Which of the four places a route name belongs to, or null (a name the bar does not know). */
export const currentPage = (name) => {
  const page = name || 'home';
  if (OF_HOME.includes(page)) return 'home';
  if (OF_RESULTS.includes(page)) return 'results';
  return OF_VIDEOS.includes(page) ? 'videos' : PAGES.includes(page) ? page : null;
};
function needsChip(n, blocks) {
  if (!(n > 0)) return '';
  const heard = blocks > 0 ? html`<span class="sr">${fmt(blocks === 1 ? H.setupBlockOne : H.setupBlockMany, { n: blocks })}</span>` : '';
  return html`<a class="chip warn needs${blocks > 0 ? ' block' : ''}" href="#preflight">${needsText(n)}${heard}</a>`;
}

/** Pure: the bar's markup. */
export const topBarView = ({ needs = 0, needsBlock = 0, search = '' } = {}) => html`<div class="brand"><span class="mark" aria-hidden="true">${AI}</span><span class="bw"><span class="sr">${AI} </span>${NAME.join(' ')}</span></div>
<nav class="nav" aria-label="${W.nav.label}">${PAGES.map((p) => html`<a class="${p}-link" href="#/${p}">${W.nav[p]}</a>`)}</nav>
<span class="setup-link">${needsChip(needs, needsBlock)}</span>
<label class="search">${icon('search')}<input id="search" type="search" placeholder="${T.search}" aria-label="${T.search}" autocomplete="off" value="${search}"><span class="kbd" aria-hidden="true">${T.searchKey}</span></label>`;

/**
 * Draws the bar into `el` and wires it: typing calls onSearch(text), Enter calls onSearch(text, { enter: true }); Ctrl K focuses the box.
 * Returns { setNeeds(n, blocks), setSearch(text) } so a page can update the chip, or clear the search, without redrawing the box.
 */
export function mountTopBar(el, { onSearch = () => {}, doc = globalThis.document, win = globalThis.window } = {}) {
  el.innerHTML = String(topBarView());
  const links = PAGES.map((page) => [page, el.querySelector(`.${page}-link`)]);
  const markCurrent = () => {
    const route = parseHash(win.location.hash);
    if (!route) return; // a plain fragment (the skip link) stays on the same page
    for (const [page, link] of links) {
      if (currentPage(route.name) === page) link?.setAttribute?.('aria-current', 'page');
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
    setNeeds(n, blocks = 0) { slot.innerHTML = String(needsChip(n, blocks)); },
    setSearch(text) { if (box.value !== text) box.value = text; }, // the text he is typing now is never written over
  });
}
