// R4-V2 P3-B3: the keyboard shortcuts sheet (opened with "?"), drawn from the one table in core/keys.js. Loaded on first use.
import { KEYS } from '../core/keys.js';
import { STRINGS as S } from '../strings/en.js';
import { esc } from './shell/rail.js';
import { modalDialog } from './pp-command.js';

const K = S.keys;
const kbd = (token) => `<kbd>${esc(token)}</kbd>`;

// One alternative: keys pressed together (Ctrl+K) or one after the other (G then T); alternatives are joined by "or".
const combo = (alt, seq) => alt.map(kbd).join(seq ? ` ${K.then} ` : '+');
const keysCell = (r) => r.keys.map((alt) => combo(alt, r.seq)).join(` ${K.or} `);

/** The table: keys, what they do, where they work. One row per entry of KEYS, one header row. */
export function keysSheetHtml() {
  const rows = KEYS.map((r) => `<tr><td>${keysCell(r)}</td><td>${esc(K.rows[r.id])}</td><td>${esc(K.scopes[r.scope])}</td></tr>`);
  const head = `<tr><th scope="col">${esc(K.keyHeading)}</th><th scope="col">${esc(K.doesHeading)}</th><th scope="col">${esc(K.whereHeading)}</th></tr>`;
  return `<table class="pp-keys-table"><caption class="u-sr-only">${esc(K.title)}</caption><thead>${head}</thead><tbody>${rows.join('')}</tbody></table>`;
}

export function openKeysSheet({ doc = document } = {}) {
  if (doc.querySelector('dialog.pp-keys[open]')) return null;
  const html = `<div class="pp-sheet-box"><div class="pp-sheet-head"><h2 id="pp-keys-title">${esc(K.title)}</h2><button class="btn btn-quiet" type="button" data-close>${esc(K.close)}</button></div><div class="pp-keys-scroll">${keysSheetHtml()}</div></div>`;
  return modalDialog(doc, { className: 'pp-keys', labelledBy: 'pp-keys-title', html });
}
