// The v2 router and its legacy adapter (plan 2.5). Hash -> route row -> page.
// A legacy row loads a v1 view exactly as public/js/app.js does (destroy the old page, show the page's shape while it
// loads, import /js/views/<name>.js, render(viewEl, rest, params), drop a render that a newer navigation has replaced);
// a v2 row loads its own module: render(pageEl, rest, params) -> optional { destroy }. A v2 view is handed a container of its own,
// detached while it renders, and the router attaches it only if its route is still current (R4-V2 F2): a slow v2 view cannot
// paint over a newer page, and it must not look up its own nodes on the document before it returns. A legacy view paints into
// #view itself (some check document.contains), so a legacy view that settles late can still overwrite a newer page: its result
// is dropped and its destroy() runs, nothing more. That is fixed per view when it moves to v2.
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
  createPage = () => globalThis.document.createElement('div'),
  resolve = resolveHash,
  onRoute = () => {},
  focus = defaultFocus,
  scrollTop = () => globalThis.scrollTo?.(0, 0),
}) {
  const guard = makeRouteGuard();
  let current = null; // what the page on screen returned from render()
  let lastPath = null; // the page last drawn, without its query: focus moves only when this changes
  let started = false; // a route has been accepted: from then on a plain fragment is not a navigation

  function showError(err) {
    const detail = String(err?.message ?? err).slice(0, 300);
    viewEl.innerHTML = `<div class="alert danger" data-load-error><p><strong>${escText(S.errors.page)}</strong> ${escText(detail)}</p><p>${escText(S.errors.pageNext)}</p></div>`;
    announce('assertive', `${S.errors.page} ${detail}`);
  }

  async function route() {
    let r = resolve(getHash());
    if (r.type === 'ignore') {
      if (started) return; // a fragment link (the skip link, an anchor) after the first page: not a navigation
      r = resolve(''); // R4-V2 F2: a first load on /#top would leave the page empty: start at Today
    }
    const gen = guard.next(); // a redirect also ends any render still in flight
    if (r.type === 'redirect') {
      replaceHash(r.hash);
      return;
    }
    started = true;
    onRoute(r);
    const leaving = current;
    current = null;
    destroyQuietly(leaving);
    viewEl.setAttribute('aria-busy', 'true');
    viewEl.innerHTML = SKELETON;
    try {
      const mod = r.kind === 'legacy' ? await loadLegacy(r.view) : await r.load();
      if (!guard.isCurrent(gen)) return;
      const page = r.kind === 'legacy' ? viewEl : createPage();
      if (page !== viewEl) page.setAttribute('data-page', r.key);
      const rendered = (await mod.render(page, r.rest, r.params)) ?? null;
      if (!guard.isCurrent(gen)) {
        destroyQuietly(rendered);
        return;
      }
      if (page !== viewEl) viewEl.replaceChildren(page);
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
