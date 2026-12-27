// App v5 shell: the icon sprite, the top bar and the router. No v2 router or CSS is loaded.
import { SPRITE } from './ui/icons.js';
import { mountTopBar } from './ui/top-bar.js';
import { createRouter } from './core/router.js';
import { ROUTES } from './core/routes.js';
import { pageTitle } from './core/page-title.js';
import { shellState } from './core/shell-state.js';
import { createSearchNav } from './core/search-nav.js';
import { installPressGuard } from './core/press-guard.js';
import { leaveGuard } from '../v2/core/leave-guard.js';
import { setErrorWords } from '../v2/core/dom.js';
import { placeNames } from './core/place-names.js';
import { mountOlderLink } from './ui/older-link.js';

setErrorWords(placeNames); // a refusal names a place of this look
installPressGuard(document); // first: a double press must not reach any screen's own handler
document.body.insertAdjacentHTML('afterbegin', SPRITE);
const searchNav = createSearchNav({ win: window, guard: leaveGuard.get });
const bar = mountTopBar(document.getElementById('top'), {
  onSearch: (search, how) => {
    shellState.patch({ search });
    searchNav(search, how);
  },
});
shellState.subscribe((next, prev) => { if (next.needs !== prev.needs || next.needsBlock !== prev.needsBlock) bar.setNeeds(next.needs, next.needsBlock); });
shellState.subscribe((next) => bar.setSearch(next.search)); // "Clear search" on Videos empties the box too
// "Setup: N to do" opens the setup list, which is on Home: from any other screen it goes there first (Home itself opens the list).
document.addEventListener('click', (ev) => {
  if (!ev.target.closest?.('a[href="#preflight"]') || document.getElementById('preflight')) return;
  ev.preventDefault();
  window.location.hash = '#/home?setup=1';
});
const view = document.getElementById('view');
const olderLink = mountOlderLink(view);
createRouter({ routes: ROUTES, view, onShown: (name) => { document.title = pageTitle(name); olderLink(); } });
