// R4-V2 P3-B3: the phone bottom bar (4 pages + More) and the More sheet. Pure builders, plus createMoreSheet().
// The sheet is opened through ONE function, present(title, bodyHtml, { onClose }) -> close. Today the app passes a v1 modal();
// when pp-dialog (P3-B2) is merged, only that function changes (it must trap Tab, close on Esc and return focus to the opener).
import { NAV } from '../../core/routes.js';
import { STRINGS as S } from '../../strings/en.js';
import { esc, icon, badgeFor, inMore } from './rail.js';

const current = (on) => (on ? ' aria-current="page"' : '');

/** The five items for #bottom-nav (it is drawn after <main>). F2's hooks are kept: data-nav, data-shell="more". */
export function bottomNav({ route = '', counts = {} } = {}) {
  const item = (n) => `<a href="${esc(n.hash)}" data-nav="${esc(n.key)}"${current(n.key === route)}><span class="pill">${icon(n.icon)}${badgeFor(n.key, counts)}</span>${esc(S.nav[n.key])}</a>`;
  const more = `<button type="button" data-shell="more" data-nav="more-p" aria-haspopup="dialog"${current(inMore(route))}><span class="pill">${icon('more')}</span>${esc(S.nav.more)}</button>`;
  return NAV.filter((n) => n.phone === 'bar').map(item).join('') + more;
}

/** The body of the More sheet: pages behind More (the open one marked), theme, keyboard help and the backup line. */
export function moreSheetHtml({ route = '', backup = '' } = {}) {
  const link = (n) => `<a href="${esc(n.hash)}"${current(n.key === route)}>${icon(n.icon)}${esc(S.nav[n.key])}</a>`;
  const keys = `<button class="btn btn-quiet" type="button" data-action="keys" aria-keyshortcuts="?">${esc(S.shell.keysHelp)}</button>`;
  const theme = '<button class="btn btn-quiet more-theme" type="button" data-shell="theme"></button>';
  const note = backup ? `<p class="pp-more-note" data-backup>${esc(backup)}</p>` : '';
  return `<nav class="sheet-body" aria-label="${esc(S.nav.moreTitle)}" data-more-sheet><div class="subnav">${NAV.filter((n) => n.phone === 'more').map(link).join('')}${theme}${keys}</div>${note}</nav>`;
}

/**
 * @param {object} deps
 * @param {(title: string, bodyHtml: string, opts: {onClose: Function}) => Function} deps.present  shows the sheet, returns its close function
 * @param {() => string} deps.getRoute   the nav key of the open page
 * @param {() => string} [deps.getBackup]
 * @param {Document} [deps.doc]
 */
export function createMoreSheet({ present, getRoute, getBackup = () => '', doc = document }) {
  let close = null;
  const closeNow = () => { const fn = close; close = null; fn?.(); };
  // A button inside the sheet that opens another sheet (keyboard help) closes this one first, so focus goes back to More.
  const onClick = (e) => { if (close && e.target instanceof Element && e.target.closest('[data-more-sheet] [data-action]')) closeNow(); };
  doc.addEventListener('click', onClick);
  return {
    open: () => { close = present(S.nav.moreTitle, moreSheetHtml({ route: getRoute(), backup: getBackup() }), { onClose: () => { close = null; } }); },
    close: closeNow,
    isOpen: () => close !== null,
    destroy: () => doc.removeEventListener('click', onClick),
  };
}
