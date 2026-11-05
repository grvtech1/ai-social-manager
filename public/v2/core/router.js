// The v2 router and its legacy adapter (plan 2.5). Hash -> route row -> page.
// A legacy row loads a v1 view exactly as public/js/app.js does (destroy the old page, show the page's shape while it
// loads, import /js/views/<name>.js, render(viewEl, rest, params), drop a render that a newer navigation has replaced);
// a v2 row loads its own module with the same contract: render(viewEl, rest, params) -> optional { destroy }.
// The page and the browser come in through createRouter()'s arguments, so the logic runs under node --test (plan X13).
import { makeRouteGuard } from '../../js/route-guard.js';
import { resolveHash } from './routes.js';
import { announce, focusHeading } from './a11y.js';
import { STRINGS as S } from '../strings/en.js';

// The page's shape while its data loads (v1's skeleton classes). The busy state is aria-busy on the view, not a live region.
const SKELETON = [
  '<div class="skeleton-view">',
  '<div class="skeleton-block skeleton-hero" aria-hidden="true"></div>',
  '<div class="skeleton-block skeleton-title" aria-hidden="true"></div>',
  '<div class="skeleton-block skeleton-line" aria-hidden="true"></div>',
  '<div class="skeleton-block skeleton-line short" aria-hidden="true"></div>',
  '<div class="skeleton-block skeleton-card" aria-hidden="true"></div>',
  '<div class="skeleton-block skeleton-card" aria-hidden="true"></div>',
  '</div>',
].join('');

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escText = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ESC[c]); // not /js/lib.js: that file needs a page to load

const VIEW_NAME = /^[a-z][a-z0-9-]*$/;
/** The v1 view `view`. The names come from the route table; the check keeps a typo or a bad row from importing another file. */
function importLegacy(view) {
  if (!VIEW_NAME.test(view)) throw new Error(S.errors.viewName);
  return import(`../../js/views/${view}.js`);
}

function destroyQuietly(page) {
  try {
    page?.destroy?.();
  } catch (err) {
    console.error('A page did not close cleanly', err);
  }
}

// A legacy page has no reliable h1, so the view itself takes focus; a v2 page focuses its heading (X8). Nothing is announced.
function defaultFocus(viewEl, route) {
  if (route.kind === 'legacy') viewEl.focus({ preventScroll: true });
  else focusHeading(viewEl);
}

/**
 * @param {object} deps
 * @param {Element} deps.viewEl       <main id="view">
 * @param {() => string} deps.getHash
 * @param {(hash: string) => void} deps.replaceHash   a redirect replaces the history entry (v1 did the same)
 * @param {(view: string) => Promise<{render: Function}>} deps.loadLegacy
 * @param {(route: object) => void} deps.onRoute      called before the page is drawn: nav, title, data-route
 */
export function createRouter({
  viewEl,
  getHash = () => globalThis.location.hash,
  replaceHash = (hash) => globalThis.location.replace(hash),
  loadLegacy = importLegacy,
  resolve = resolveHash,
  onRoute = () => {},
  focus = defaultFocus,
  scrollTop = () => globalThis.scrollTo?.(0, 0),
}) {
  const guard = makeRouteGuard();
  let current = null; // what the page on screen returned from render()
  let lastPath = null; // the page last drawn, without its query: focus moves only when this changes

  function showError(err) {
    const detail = String(err?.message ?? err).slice(0, 300);
    viewEl.innerHTML = `<div class="alert danger" data-load-error><p><strong>${escText(S.errors.page)}</strong> ${escText(detail)}</p><p>${escText(S.errors.pageNext)}</p></div>`;
    announce('assertive', `${S.errors.page} ${detail}`);
  }

  async function route() {
    const r = resolve(getHash());
    if (r.type === 'ignore') return; // a fragment link: not a navigation
    const gen = guard.next(); // a redirect also ends any render still in flight
    if (r.type === 'redirect') {
      replaceHash(r.hash);
      return;
    }
    onRoute(r);
    const leaving = current;
    current = null;
    destroyQuietly(leaving);
    viewEl.setAttribute('aria-busy', 'true');
    viewEl.innerHTML = SKELETON;
    try {
      const mod = r.kind === 'legacy' ? await loadLegacy(r.view) : await r.load();
      if (!guard.isCurrent(gen)) return;
      const rendered = (await mod.render(viewEl, r.rest, r.params)) ?? null;
      if (!guard.isCurrent(gen)) {
        destroyQuietly(rendered);
        return;
      }
      current = rendered;
    } catch (err) {
      if (!guard.isCurrent(gen)) return;
      showError(err);
    }
    if (!guard.isCurrent(gen)) return;
    viewEl.removeAttribute('aria-busy');
    const moved = lastPath !== null && lastPath !== r.path;
    lastPath = r.path;
    if (moved) {
      focus(viewEl, r);
      scrollTop();
    }
  }

  return { route };
}
