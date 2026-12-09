// App v5: its own small hash router (v2's router imports v2's routes, so it is not reused). Pure at import.
import { parseHash } from '../../v2/core/route-parse.js';

const HOME = 'home';

/** The route for a hash: a known name, else Home (only Home exists for now). null for a fragment that is not a route ("#view"). */
export function resolveRoute(hash, known) {
  const r = parseHash(hash);
  if (!r) return null;
  return { name: known.includes(r.name) ? r.name : HOME, rest: r.rest, params: r.params };
}

/**
 * routes: { name: () => import(...) } whose module exports mount(view, route) -> optional cleanup().
 * Mounts the route for the current hash and again on every hashchange. Returns stop().
 */
export function createRouter({ routes, view, win = globalThis.window }) {
  let cleanup = null;
  let turn = 0;
  async function show() {
    // A plain fragment (the skip link, #preflight) leaves the page alone, but on the first load it still opens Home.
    const route = resolveRoute(win.location.hash, Object.keys(routes)) ?? (turn === 0 ? resolveRoute('', [HOME]) : null);
    if (!route) return;
    const mine = ++turn;
    const mod = await routes[route.name]();
    if (mine !== turn) return; // a newer navigation won
    if (typeof cleanup === 'function') cleanup();
    view.setAttribute('aria-busy', 'true');
    cleanup = await mod.mount(view, route);
  }
  const onChange = () => { show().catch((err) => console.error('The page could not open', err)); };
  win.addEventListener('hashchange', onChange);
  onChange();
  return () => {
    win.removeEventListener('hashchange', onChange);
    if (typeof cleanup === 'function') cleanup();
  };
}
