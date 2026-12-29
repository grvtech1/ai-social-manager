// App v5: its own small hash router (v2's router imports v2's routes, so it is not reused). Pure at import.
import { parseHash } from '../../v2/core/route-parse.js';
import { leaveGuard } from '../../v2/core/leave-guard.js';
import { STRINGS } from '../strings/en.js';
import { kept } from './kept.js';

const HOME = 'home';
const S = STRINGS.shell;

/**
 * Asks for a screen's files all at once, before its import() finds them one layer at a time. The shell carries the lists
 * (src/web/asset-map.js); a page with plain paths has none and nothing happens.
 */
function nameFiles(doc, name) {
  const block = doc?.getElementById?.('route-files');
  for (const url of block ? JSON.parse(block.textContent)[name] ?? [] : []) {
    doc.head.append(Object.assign(doc.createElement('link'), { rel: 'modulepreload', href: kept(url) }));
  }
}

// The older screens' names, still written by the app's own messages (Telegram, the health page): each moves to the screen here that shows the
// same thing. #/studio/<id> is the "AI Edit has stopped" message: its decisions (leave a line out, record it again) are on Takes.
const PLAIN_MOVES = Object.freeze({ research: '#/ideas', community: '#/comments', analytics: '#/results', operations: '#/settings/operations' });
const SETUP_TABS = Object.freeze({ publishing: 'accounts', ai: 'ai', production: 'voice', advanced: 'system' });
// Two warnings share the older Advanced tab, so their links say which one they are (the older screens skip the extra word).
const WARNED = Object.freeze({ backup: '#/settings/operations?field=backups', kaggle: '#/settings/accounts?field=kaggle_api_token' });

/** The address here for an older one, else null. */
export function movedHash(hash) {
  const r = parseHash(hash);
  if (!r) return null;
  if (Object.hasOwn(PLAIN_MOVES, r.name)) return PLAIN_MOVES[r.name];
  if (r.name === 'studio') return /^[A-Za-z0-9_-]+$/.test(r.rest[0] ?? '') ? `#/takes/${r.rest[0]}` : '#/videos';
  if (r.name === 'setup' && Object.hasOwn(WARNED, r.params.what ?? '')) return WARNED[r.params.what];
  if (r.name === 'setup') return Object.hasOwn(SETUP_TABS, r.params.tab ?? '') ? `#/settings/${SETUP_TABS[r.params.tab]}` : '#/settings';
  return null;
}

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
 * A route whose loader has `onePage: true` is one page for all its addresses (#/name, #/name?...): it follows the address itself and is not
 * mounted again while it is on screen.
 *
 * The leave veto is v2's contract (v2/core/leave-guard.js): the page on screen may register ONE guard, and on every change to another route the
 * router asks it BEFORE it destroys or replaces the page. true: go on. false: stay. A promise: the page is asking him; the old address is put back
 * (history.go by the distance the browser moved where the Navigation API tells it, else replaceState) and the router goes on only after a yes,
 * once, with no second question for that move. One question at a time. A guard that throws counts as "stay". A plain fragment is not a move.
 * `onShown(name)` is told which screen is on the page once it has mounted, and null when it could not open (the tab title follows it).
 * The last four options are the ways the router moves the browser; tests pass spies.
 */
export function createRouter({
  routes, view, win = globalThis.window, onError = (err) => console.error('The page could not open', err),
  leave = leaveGuard,
  onShown = () => {},
  onOpening = () => {}, // `name` is on its way: its title and its labels stand at once, while it still loads
  index = () => win?.navigation?.currentEntry?.index ?? null,
  traverse = (delta) => win?.history?.go?.(delta),
  restore = (hash) => win?.history?.replaceState?.(null, '', hash || '#'),
  goTo = (hash) => { win.location.hash = hash; },
}) {
  const named = new Set(); // screens whose files the page has asked for
  let cleanup = null;
  let shown = null; // key of the route that is mounted now
  let turn = 0;
  let opening = false; // a page is on its way (its code loads, or it mounts): `shown` is still the page it replaces until it has mounted
  let shownHash = null; // the address of the page on screen (to put back after a move that was refused)
  let shownIndex = null; // its history entry, where the Navigation API tells
  let undoing = null; // the address our own history.go() is about to bring back: that one hashchange is not a move
  // He said yes while that walk back was still travelling: go to this address once it has landed. It is only ever set while `undoing` is set, and
  // the next hashchange that comes with a route (show()) uses both up, so no other place has to clear it.
  let afterUndo = null;
  let question = null; // the question he is being asked now (a token): one question at a time; a page that is closed takes it with it
  let approvedFor = null; // the address he agreed to go to: that one move is not asked about again
  let questionGen = 0; // an answer that comes after another page was drawn (or after stop) is dropped
  const end = () => {
    if (typeof cleanup === 'function') cleanup();
    cleanup = null;
    shown = null;
    question = null; // a question that never ends must not hold the next page's questions (its late answer is dropped by questionGen)
    leave.clear(); // the page takes its guard with it; the next page registers its own
  };
  function undoMove() {
    const now = index();
    if (now !== null && shownIndex !== null && now !== shownIndex) {
      undoing = shownHash;
      traverse(shownIndex - now);
    } else {
      restore(shownHash);
    }
  }
  function proceed(target) {
    approvedFor = target; // the move he agreed to is not asked about again; show() uses this up
    // Where the browser already is no hashchange will come, and the approval would stay behind for the next move to that address: show it now.
    if (win.location.hash === target) show();
    else goTo(target);
  }
  /** May the page on screen be left for the address `target`? true: go on. false: the move was undone (an answer, if he is asked, comes later). */
  function mayLeave(target) {
    const ask = leave.get();
    if (shown === null || !ask || target === shownHash) return true;
    if (question !== null) {
      undoMove();
      return false;
    }
    let verdict;
    try {
      verdict = ask({ from: shownHash, to: target });
    } catch (err) {
      console.error('A page could not answer the leave question; it stays', err);
      verdict = false;
    }
    if (verdict === true) return true;
    undoMove();
    if (typeof verdict?.then !== 'function') return false;
    const mine = {};
    question = mine;
    const ticket = questionGen;
    Promise.resolve(verdict).then((ok) => {
      if (ok !== true || ticket !== questionGen) return;
      // history.go() lands later than any answer. Setting the address now would set the one the browser is still on (nothing happens), the
      // walk back would then land on the old page, and the move he agreed to would never run. So wait for the landing (see show()).
      if (undoing !== null) afterUndo = target;
      else proceed(target);
    }).catch((err) => {
      console.error('A page could not answer the leave question; it stays', err);
    }).finally(() => { if (question === mine) question = null; });
    return false;
  }
  function showFailure() {
    end();
    view.innerHTML = `<div class="wrap"><div class="board-state" role="alert"><span>${S.openFailed}</span><button type="button" class="btn sm">${S.reload}</button></div></div>`;
    view.removeAttribute('aria-busy');
    view.querySelector('button')?.addEventListener('click', () => win.location.reload());
  }
  async function show() {
    const moved = movedHash(win.location.hash);
    if (moved) restore(moved); // the same history entry: Back never meets the older name
    // A plain fragment (the skip link, #preflight) leaves the page alone, but on the first load it still opens Home.
    const route = resolveRoute(win.location.hash, Object.keys(routes)) ?? (turn === 0 ? resolveRoute('', [HOME]) : null);
    if (!route) return;
    const hash = win.location.hash;
    if (undoing !== null) {
      const expected = undoing;
      undoing = null;
      if (hash === expected) { // the walk back we asked for has landed: it is not a move; if he had already said yes, the move he agreed to goes on now
        const next = afterUndo;
        afterUndo = null;
        if (next !== null) proceed(next);
        return;
      }
      afterUndo = null; // something else came first: that old yes is stale
    }
    const approved = approvedFor !== null && approvedFor === hash;
    approvedFor = null;
    const onePage = Boolean(routes[route.name].onePage);
    const key = JSON.stringify(onePage ? { name: route.name } : route);
    if (key === shown) {
      if (onePage && !opening) { shownHash = hash; shownIndex = index(); } // the page on screen moved by itself: that is where a refused move goes back to
      if (opening) { // he went back to the page on screen while another page was still on its way: that opening is cancelled (it has not touched the screen yet)
        turn += 1; // (a question he is being asked keeps its answer: the page that asked it is the page still on screen)
        opening = false;
        shownHash = hash;
        shownIndex = index();
        onOpening(route.name);
      }
      return;
    }
    if (!approved && !mayLeave(hash)) return; // the page on screen is asked BEFORE anything is destroyed or replaced
    const mine = ++turn;
    opening = true;
    onOpening(route.name);
    shownHash = hash;
    shownIndex = index();
    questionGen += 1;
    try {
      if (!named.has(route.name)) {
        named.add(route.name);
        nameFiles(win?.document, route.name);
      }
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
      opening = false;
      onShown(route.name);
    } catch (err) {
      if (mine !== turn) return;
      opening = false;
      onError(err);
      showFailure();
      onShown(null);
    }
  }
  const onChange = () => { show(); };
  win.addEventListener('hashchange', onChange);
  onChange();
  return () => {
    win.removeEventListener('hashchange', onChange);
    questionGen += 1; // a late answer goes nowhere
    end();
  };
}
