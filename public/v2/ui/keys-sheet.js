// R4-V2 P3-B3: the keyboard shortcuts sheet (opened with "?"), drawn from the one table in core/keys.js, with the switch that turns the
// single-key shortcuts off (WCAG 2.1.4). Loaded on first use.
import { BOUND_KEYS } from '../core/keys.js';
import { STRINGS as S } from '../strings/en.js';
import { esc, createSayer } from './shell/rail.js';
import { modalDialog } from './pp-command.js';

const K = S.keys;
const kbd = (token) => `<kbd>${esc(token)}</kbd>`;

// One alternative: keys pressed together (Ctrl+K) or one after the other (G then T); alternatives are joined by "or".
const combo = (alt, seq) => alt.map(kbd).join(seq ? ` ${K.then} ` : '+');
const keysCell = (r) => r.keys.map((alt) => combo(alt, r.seq)).join(` ${K.or} `);

/** The table: keys, what they do, where they work. One row per key that does something today (BOUND_KEYS), one header row. */
export function keysSheetHtml() {
  const rows = BOUND_KEYS.map((r) => `<tr><td>${keysCell(r)}</td><td>${esc(K.rows[r.id])}</td><td>${esc(K.scopes[r.scope])}</td></tr>`);
  const head = `<tr><th scope="col">${esc(K.keyHeading)}</th><th scope="col">${esc(K.doesHeading)}</th><th scope="col">${esc(K.whereHeading)}</th></tr>`;
  return `<table class="pp-keys-table"><caption class="u-sr-only">${esc(K.title)}</caption><thead>${head}</thead><tbody>${rows.join('')}</tbody></table>`;
}

/**
 * The whole sheet. The table scrolls, so its box is a focusable, named region (a keyboard user can scroll it). The switch, its hint
 * and a status line (a live region inside the sheet: the page's regions are inert behind a modal) sit above it.
 */
export function keysSheetBox() {
  return `<div class="pp-sheet-box"><div class="pp-sheet-head"><h2 id="pp-keys-title">${esc(K.title)}</h2><button class="btn btn-quiet" type="button" data-close>${esc(K.close)}</button></div>
<label class="pp-keys-switch"><input type="checkbox" data-single-keys>${esc(K.singleKeys)}</label>
<p class="pp-keys-hint" id="pp-keys-hint">${esc(K.singleKeysHint)}</p>
<p class="u-sr-only" role="status" data-status></p>
<div class="pp-keys-scroll" tabindex="0" role="region" aria-labelledby="pp-keys-title">${keysSheetHtml()}</div></div>`;
}

/** `singleKeys` is { isOn, set } from core/keys.js; without it the switch starts on and changes nothing. */
export function openKeysSheet({ doc = document, singleKeys = null } = {}) {
  if (doc.querySelector('dialog.pp-keys[open]')) return null;
  const sheet = modalDialog(doc, { className: 'pp-keys', labelledBy: 'pp-keys-title', html: keysSheetBox() });
  const box = sheet.dialog.querySelector('[data-single-keys]');
  box.checked = singleKeys?.isOn() ?? true;
  box.setAttribute('aria-describedby', 'pp-keys-hint');
  const sayer = createSayer(sheet.dialog.querySelector('[data-status]'));
  box.addEventListener('change', () => {
    singleKeys?.set(box.checked);
    sayer.say(box.checked ? K.singleKeysOnSaid : K.singleKeysOffSaid);
  });
  return sheet;
}
