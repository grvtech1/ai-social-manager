// App v5 top bar: the brand, the four places (Home, Videos, Results, Settings; each marked as the current page on its own route), the
// "Setup: N to do" chip that opens the setup list on Home (the only place that says it; strong when a row blocks making videos), and the search box
// (Ctrl K jumps to it; its list of everything is ui/find.box.js, and on My videos it also filters that page).
import { parseHash } from '../../v2/core/route-parse.js';
import { html } from '../core/html.js';
import { ROUTES } from '../core/routes.js';
import { icon } from './icons.js';
import { STRINGS, fmt } from '../strings/en.js';
import { home as W } from '../strings/en.home.js';
import { needsText } from '../features/home/home.model.js';
import { FIND } from '../strings/en.find-all.js';
import { QUESTIONS } from '../core/press-guard.js';

const T = STRINGS.top;
const [AI, ...NAME] = STRINGS.app.name.split(' '); // his logo: "AI" on a yellow tile, then the name
const PAGES = Object.freeze(['home', 'videos', 'results', 'settings']);
const H = STRINGS.home;
/** Which of the four places a route name belongs to (the route table says it), or null for a name that is no screen. */
export const currentPage = (name) => {
  const page = name || 'home';
  return Object.hasOwn(ROUTES, page) ? ROUTES[page].place : null;
};
// a sheet or a question that stands over the page: a key must not walk away from under it
const OVER = `${QUESTIONS}, [role="dialog"]`;
const onScreen = (el) => Boolean(el?.getClientRects?.().length);

/** Alt 1 to 4 -> the place of that tab, or null for every other press. */
export function tabForKey(ev) {
  if (!ev.altKey || ev.ctrlKey || ev.metaKey || ev.shiftKey || ev.repeat || ev.isComposing || ev.defaultPrevented) return null;
  return PAGES[['Digit1', 'Digit2', 'Digit3', 'Digit4'].indexOf(ev.code)] ?? null;
}

function needsChip(n, blocks) {
  if (!(n > 0)) return '';
  const heard = blocks > 0 ? html`<span class="sr">${fmt(blocks === 1 ? H.setupBlockOne : H.setupBlockMany, { n: blocks })}</span>` : '';
  return html`<a class="chip warn needs${blocks > 0 ? ' block' : ''}" href="#preflight">${needsText(n)}${heard}</a>`;
}

/** Pure: the bar's markup. */
export const topBarView = ({ needs = 0, needsBlock = 0, search = '' } = {}) => html`<div class="brand"><span class="mark" aria-hidden="true">${AI}</span><span class="bw"><span class="sr">${AI} </span>${NAME.join(' ')}</span></div>
<nav class="nav" aria-label="${W.nav.label}">${PAGES.map((p, i) => html`<a class="${p}-link" href="#/${p}" title="Alt ${i + 1}">${W.nav[p]}</a>`)}</nav>
<span class="setup-link">${needsChip(needs, needsBlock)}</span>
<label class="search">${icon('search')}<input id="search" type="search" placeholder="${FIND.box}" aria-label="${FIND.box}" autocomplete="off" value="${search}"><span class="kbd" aria-hidden="true">${T.searchKey}</span></label>`;

/**
 * Draws the bar into `el` and wires it: typing calls onSearch(text); Ctrl K focuses the box.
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
  doc.addEventListener('keydown', (ev) => {
    if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'k') {
      ev.preventDefault();
      box.focus();
    }
    const page = tabForKey(ev);
    const [, tab] = links.find(([p]) => p === page) ?? [];
    if (!onScreen(tab)) return; // no tabs on this screen
    ev.preventDefault();
    if (![...doc.querySelectorAll(OVER)].some(onScreen)) tab.click(); // the tab's own press: it asks before anything unsaved is left
  });
  const slot = el.querySelector('.setup-link');
  return Object.freeze({
    setNeeds(n, blocks = 0) { slot.innerHTML = String(needsChip(n, blocks)); },
    setSearch(text) { if (box.value !== text) box.value = text; }, // the text he is typing now is never written over
  });
}
