// UI3, Script screen: "Earlier versions", a pile of paper at the end of the page. Put away it is one sheet with the older ones under it; spread
// out it is one list (when, who, what changed), and Look lays that old script open under its line, read only, with what is different marked.
// Pure: state + ui.old (versions.model.js OLD_QUIET) in, markup out; every value is escaped by core/html.js. Styles: css/script-tries.css.
import { html } from '../../core/html.js';
import { STRINGS, fmt } from '../../strings/en.js';
import { OLD as O } from '../../strings/en.script-tries.js';
import { backQuestion, besideNow, pileOf, shutReason, whenText } from './versions.model.js';
import { confirmView } from './confirm.view.js';

const SHOWN = 6; // older versions in the list before "Show all"
const off = (on) => (on ? html` disabled` : '');

/** The words of a line; what the other text does not have is marked. */
export const partsView = (parts) => html`${parts.map((p, i) => html`${i ? ' ' : ''}${p.same ? p.text : html`<mark>${p.text}</mark>`}`)}`;

/** What was done stands out; what comes next is plain text after it. */
export function doneView(message) {
  const end = message.indexOf('. ') + 1 || message.length;
  return html`<b>${message.slice(0, end)}</b>${message.slice(end)}`;
}

function backView(state, row, old) {
  if (old.step === 'warn') return confirmView({ ...backQuestion(state, row), attr: 'old', hold: true, off: old.busy !== '' });
  const shut = shutReason(state) || (state.canWrite ? '' : STRINGS.script.laptop);
  return html`${shut ? html`<p class="why">${shut}</p>` : ''}<div class="acts">${shut ? '' : html`<button type="button" class="btn" data-old="back">${O.back}</button>`}<button type="button" class="btn" data-old="close">${O.close}</button></div>`;
}

function sheetView(state, row, old, id) {
  const beside = besideNow(old.script, state);
  const has = (kind) => beside.lines.some((l) => l.kind === kind);
  const gone = beside.gone === 1 ? O.goneOne : beside.gone ? fmt(O.goneMany, { n: beside.gone }) : '';
  const words = !beside.lines.length ? html`<p>${O.empty}</p>`
    : html`${beside.same ? html`<p class="oldv-key">${O.sameWords}</p>` : ''}${has('near') ? html`<p class="oldv-key"><mark>${O.key}</mark></p>` : ''}${has('new') ? html`<p class="oldv-key bar">${O.keyBar}</p>` : ''}
<ol class="oldv-lines"${state.lang ? html` lang="${state.lang}"` : ''}>${beside.lines.map((l) => html`<li class="${l.kind}">${partsView(l.parts)}</li>`)}</ol>${gone ? html`<p class="oldv-key">${gone}</p>` : ''}`;
  return html`<div class="oldv-sheet" role="group" aria-label="${fmt(O.sheet, { n: row.no })}. ${O.readOnly}" tabindex="-1" data-hold="oldv"><p class="oldv-ro">${O.readOnly}</p>${words}
${old.error ? html`<p class="say bad" role="alert">${old.error}${old.toEdit ? html` <a class="link" href="#/edit/${encodeURIComponent(id)}">${O.toEdit}</a>` : ''}</p>` : ''}${old.busy === 'back' ? html`<p class="say" role="status">${O.busy}</p>` : ''}${backView(state, row, old)}</div>`;
}

function rowView(state, row, old, id) {
  const now = row.id === state.versionId;
  const open = old.id === row.id;
  const when = whenText(row.at);
  const stamp = row.hadOk ? html` <span class="oldv-stamp ok">${O.hadOk}</span>` : row.refused ? html` <span class="oldv-stamp no">${O.refused}</span>` : '';
  const under = !open ? '' : old.script ? sheetView(state, row, old, id)
    : old.error ? html`<p class="say bad" role="alert">${old.error}</p>` : html`<p class="say" role="status">${fmt(O.loading, { n: row.no })}</p>`;
  return html`<li class="oldv-row${now ? ' now' : ''}"><time class="oldv-when" datetime="${row.at}">${when}</time><span class="oldv-who ${row.by}">${O.who[row.by]}</span><p class="oldv-what"><b>${fmt(O.no, { n: row.no })}</b> ${row.what}${stamp}</p>${now ? html`<span class="oldv-in">${O.now}</span>`
    : html`<button type="button" class="btn sm" data-old-look="${row.id}" aria-expanded="${open ? 'true' : 'false'}" aria-label="${open ? O.close : fmt(O.lookAria, { n: row.no, when })}"${off(old.busy !== '')}>${open ? O.close : O.look}</button>`}${under}</li>`;
}

/** Nothing when the script never changed: an empty pile says nothing. under: what stands under the message ("What was wrong?"). */
export function versionsView(state, old, { id, under = '' }) {
  const pile = pileOf(state);
  if (!pile) return '';
  const { now, older } = pile;
  const shown = old.all || older.length <= SHOWN + 1 ? older : older.slice(0, SHOWN);
  const count = older.length === 1 ? O.countOne : fmt(O.countMany, { n: older.length });
  return html`<section class="oldv${old.open ? ' open' : ''}" aria-labelledby="oldv-title"><div class="oldv-page"><div class="oldv-top"><div><h3 id="oldv-title">${O.title}</h3><p>${count} ${fmt(O.last, { who: O.who[now.by], when: whenText(now.at) })}</p></div><button type="button" class="btn" data-old="toggle" aria-expanded="${old.open ? 'true' : 'false'}"${off(old.busy !== '')}>${old.open ? O.hide : O.show}</button></div>
${old.message ? html`<p class="say" role="status" aria-live="polite">${doneView(old.message)}</p>` : ''}${under}${old.open ? html`<ol class="oldv-list">${[now, ...shown].map((row) => rowView(state, row, old, id))}</ol>${shown.length < older.length ? html`<button type="button" class="btn" data-old="all">${fmt(O.all, { n: older.length })}</button>` : ''}` : ''}</div></section>`;
}
