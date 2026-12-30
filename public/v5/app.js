// App v5 shell: the icon sprite, the top bar and the router. No v2 router or CSS is loaded.
import { SPRITE } from './ui/icons.js';
import { mountTopBar } from './ui/top-bar.js';
import { createRouter } from './core/router.js';
import { ROUTES } from './core/routes.js';
import { pageTitle } from './core/page-title.js';
import { shellState } from './core/shell-state.js';
import { createSearchNav } from './core/search-nav.js';
import { mountFindBox } from './ui/find.box.js';
import { mountBrief } from './ui/brief.sheet.js';
import { installPressGuard } from './core/press-guard.js';
import { api, onRefused, setErrorWords, setToken } from '../v2/core/dom.js';
import { placeNames } from './core/place-names.js';
import { mountOlderLink } from './ui/older-link.js';
import { mountLabels } from './ui/sub-labels.js';
import { readWaiting } from './features/pictures/pictures.waiting.js';
import { mountSignedOut } from './ui/signed-out.js';

setErrorWords(placeNames); // a refusal names a place of this look
installPressGuard(document); // first: a double press must not reach any screen's own handler
document.body.insertAdjacentHTML('afterbegin', SPRITE);
const bar = mountTopBar(document.getElementById('top'), { onSearch: (search) => shellState.patch({ search }) });
const openBrief = mountBrief({ doc: document, win: window, api });
mountFindBox(document.getElementById('top'), {
  brief: openBrief,
  go: createSearchNav({ win: window }),
  // A picked line is where he goes: the box is emptied, so My videos is not left filtered by it (a video with no screen of its own keeps its title there).
  picked: (line) => shellState.patch({ search: line.search ?? '' }),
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
mountSignedOut(view, { api, onRefused, setToken });
const olderLink = mountOlderLink(view);
const labels = mountLabels(view, { api });
const countWaiting = () => { readWaiting(api).then((n) => bar.setWaiting(n)); }; // read again on every screen: an approved post leaves the number at once
createRouter({ routes: ROUTES, view, onOpening: (name) => { document.title = pageTitle(name); labels(); countWaiting(); }, onShown: (name) => { document.title = pageTitle(name); olderLink(); } });
