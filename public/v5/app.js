// App v5 shell: the icon sprite, the top bar and the router. No v2 router or CSS is loaded.
import { SPRITE } from './ui/icons.js';
import { mountTopBar } from './ui/top-bar.js';
import { createRouter } from './core/router.js';
import { ROUTES } from './core/routes.js';
import { shellState } from './core/shell-state.js';
import { installPressGuard } from './core/press-guard.js';

installPressGuard(document); // first: a double press must not reach any screen's own handler
document.body.insertAdjacentHTML('afterbegin', SPRITE);
const bar = mountTopBar(document.getElementById('top'), { onSearch: (search) => shellState.patch({ search }) });
shellState.subscribe((next, prev) => { if (next.needs !== prev.needs) bar.setNeeds(next.needs); });
createRouter({ routes: ROUTES, view: document.getElementById('view') });
