// App v5: its own small hash router (v2's router imports v2's routes, so it is not reused). Pure at import.
import { parseHash } from '../../v2/core/route-parse.js';
import { STRINGS } from '../strings/en.js';

const HOME = 'home';
const S = STRINGS.shell;

/** The route for a hash: a known name, else Home (only Home exists for now). null for a fragment that is not a route ("#view"). */
export function resolveRoute(hash, known) {
  const r = parseHash(hash);
  if (!r) return null;
  return { name: known.includes(r.name) ? r.name : HOME, rest: r.rest, params: r.params };
}

/**
 * routes: { name: () => import(...) } whose module exports mount(view, route) -> optional cleanup().
 * Mounts the route for the current hash and again on every hashchange (not when it is the route already shown).
 * A route that cannot open leaves a short message with a Reload button. Returns stop().
 */
export function createRouter({ routes, view, win = globalThis.window, onError = (err) => console.error('The page could not open', err) }) {
  let cleanup = null;
  let shown = null; // key of the route that is mounted now
  let turn = 0;
  const end = () => {
    if (typeof cleanup === 'function') cleanup();
    cleanup = null;
    shown = null;
  };
  function showFailure() {
    end();
    view.innerHTML = `<div class="wrap"><div class="board-state" role="alert"><span>${S.openFailed}</span><button type="button" class="btn sm">${S.reload}</button></div></div>`;
    view.removeAttribute('aria-busy');
    view.querySelector('button')?.addEventListener('click', () => win.location.reload());
  }
  async function show() {
    // A plain fragment (the skip link, #preflight) leaves the page alone, but on the first load it still opens Home.
    const route = resolveRoute(win.location.hash, Object.keys(routes)) ?? (turn === 0 ? resolveRoute('', [HOME]) : null);
    if (!route) return;
    const mine = ++turn;
    const key = JSON.stringify(route);
    if (key === shown) return;
    try {
      const mod = await routes[route.name]();
      if (mine !== turn) return; // a newer navigation won
      end();
      view.setAttribute('aria-busy', 'true');
      const next = await mod.mount(view, route);
      if (mine !== turn) { // a newer navigation started while this one was mounting: let this one go
        if (typeof next === 'function') next();
        return;
      }
      cleanup = next;
      shown = key;
    } catch (err) {
      if (mine !== turn) return;
      onError(err);
      showFailure();
    }
  }
  const onChange = () => { show(); };
  win.addEventListener('hashchange', onChange);
  onChange();
  return () => {
    win.removeEventListener('hashchange', onChange);
    end();
  };
}
