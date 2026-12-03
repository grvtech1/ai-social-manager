// R4-V2 P3-B3: the phone bottom bar (4 pages + More) and the More sheet. bottomNav() is a pure string builder; the sheet's content is
// built from DOM nodes (never innerHTML) and shown by pp-dialog (P3-B2), which traps Tab, closes on Esc and returns focus to More.
// The sheet is opened through ONE function, present(title, node, { onClose }) -> Promise of { close }: the app passes pp-dialog's
// createDialog(...).open(); a different dialog means changing only that function.
import { NAV } from '../../core/routes.js';
import { STRINGS as S } from '../../strings/en.js';
import { esc, icon, badgeFor, inMore, createSayer } from './rail.js';

const current = (on) => (on ? ' aria-current="page"' : '');
const SVG_NS = 'http://www.w3.org/2000/svg';

/** The five items for #bottom-nav (it is drawn after <main>). F2's hooks are kept: data-nav, data-shell="more". */
export function bottomNav({ route = '', counts = {}, navItems = NAV } = {}) {
  const item = (n) => `<a href="${esc(n.hash)}" data-nav="${esc(n.key)}"${current(n.key === route)}><span class="pill">${icon(n.icon)}${badgeFor(n.key, counts)}</span>${esc(S.nav[n.key])}</a>`;
  const more = `<button type="button" data-shell="more" data-nav="more-p" aria-haspopup="dialog"${current(inMore(route, navItems))}><span class="pill">${icon('more')}</span>${esc(S.nav.more)}</button>`;
  return navItems.filter((n) => n.phone === 'bar').map(item).join('') + more;
}

const node = (doc, tag, attrs = {}, ...kids) => {
  const el = doc.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== null && v !== undefined) el.setAttribute(k, v);
  el.append(...kids);
  return el;
};

function iconNode(doc, name) {
  const svg = doc.createElementNS(SVG_NS, 'svg');
  for (const [k, v] of Object.entries({ class: 'i', width: '24', height: '24', 'aria-hidden': 'true', focusable: 'false' })) svg.setAttribute(k, v);
  const use = doc.createElementNS(SVG_NS, 'use');
  use.setAttribute('href', `#i-${name}`);
  svg.append(use);
  return svg;
}

/**
 * The body of the More sheet: pages behind More (the open one marked), theme, keyboard help, the backup line and a status line.
 * Returns { node, statusEl }; statusEl is a live region INSIDE the sheet (the page's regions are inert behind a modal).
 */
export function moreSheetNode(doc, { route = '', backup = '', navItems = NAV } = {}) {
  const link = (n) => node(doc, 'a', { href: n.hash, 'aria-current': n.key === route ? 'page' : null }, iconNode(doc, n.icon), S.nav[n.key]);
  const theme = node(doc, 'button', { class: 'btn btn-quiet more-theme', type: 'button', 'data-shell': 'theme' });
  const keys = node(doc, 'button', { class: 'btn btn-quiet pp-more-keys', type: 'button', 'data-action': 'keys', 'aria-keyshortcuts': '?' }, S.shell.keysHelp);
  const list = node(doc, 'div', { class: 'subnav' }, ...navItems.filter((n) => n.phone === 'more').map(link), theme, keys);
  const note = backup ? node(doc, 'p', { class: 'pp-more-note', 'data-backup': '' }, backup) : null;
  const statusEl = node(doc, 'p', { class: 'u-sr-only', role: 'status' });
  const root = node(doc, 'nav', { class: 'sheet-body', 'aria-label': S.nav.moreTitle, 'data-more-sheet': '' }, list, ...(note ? [note] : []), statusEl);
  return { node: root, statusEl };
}

/**
 * @param {object} deps
 * @param {(title: string, content: Node, opts: {onClose: Function}) => Promise<{close: Function}>} deps.present  shows the sheet
 * @param {() => string} deps.getRoute   the nav key of the open page
 * @param {() => string} [deps.getBackup]
 * @param {Document} [deps.doc]
 * @param {{setTimeout: Function, clearTimeout: Function}} [deps.timers]
 */
export function createMoreSheet({ present, getRoute, getNavItems = () => NAV, getBackup = () => '', doc = document, timers = globalThis }) {
  let handle = null;
  let opening = false;
  let closeWhenReady = false;
  let sayer = null;

  const closeNow = () => {
    if (opening) { closeWhenReady = true; return; } // the sheet is still loading: close it as soon as it is there
    const h = handle;
    handle = null;
    h?.close();
  };
  // A button inside the sheet that starts another action (keyboard help) closes this sheet first, so focus goes back to More.
  const onClick = (e) => { if ((handle || opening) && e.target?.closest?.('[data-more-sheet] [data-action]')) closeNow(); };
  doc.addEventListener('click', onClick);

  return {
    open: async () => {
      if (opening || handle) return;
      opening = true;
      closeWhenReady = false;
      const built = moreSheetNode(doc, { route: getRoute(), backup: getBackup(), navItems: getNavItems() });
      sayer = createSayer(built.statusEl, timers);
      const onClose = () => { handle = null; sayer?.cancel(); sayer = null; };
      try {
        handle = await present(S.nav.moreTitle, built.node, { onClose });
      } finally {
        opening = false;
      }
      if (closeWhenReady) closeNow();
    },
    close: closeNow,
    say: (text) => sayer?.say(text),
    isOpen: () => opening || handle !== null,
    destroy: () => doc.removeEventListener('click', onClick),
  };
}
