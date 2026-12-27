// "What changed" on the Edit screen (pure views): the panel that stands beside his words, one line of the list per press, newest first. An opened
// line shows the words without that change and with it, and the way back. No style attribute. The head's button is in edit.view.js.
import { html } from '../../core/html.js';
import { fmt } from '../../strings/en.js';
import { CHANGES as C } from '../../strings/en.edit-changes.js';

const wordView = ({ text, mark }) => {
  if (mark === 'del') return html`<del>${text}</del> `;
  if (mark === 'ins') return html`<ins>${text}</ins> `;
  return html`${text} `;
};
const sideView = ({ label, words }) => html`<div class="chg-side"><dt>${label}</dt><dd>${words.length ? words.map(wordView) : C.nothing}</dd></div>`;
const cardView = ({ title, sides }) => html`<div class="chg-card"><h4>${title}</h4>${sides.length ? html`<dl>${sides.map(sideView)}</dl>` : ''}</div>`;

/** `detail`: null while it is read, { failed: why } when it could not be, else detailOf()'s answer. */
function wordsView(detail) {
  if (!detail) return html`<p class="fxp-help">${C.loading}</p>`;
  if (detail.failed !== undefined) return html`<p class="say bad">${fmt(C.failed, { why: detail.failed })}</p>`;
  if (!detail.cards.length) return html`<p class="fxp-help">${C.noWords}</p>`;
  return html`${detail.cards.map(cardView)}${detail.more ? html`<p class="fxp-help">${detail.more}</p>` : ''}`;
}

function backView(row, { busy, locked }) {
  if (!row.applied) return html`<p class="fxp-help">${C.redoBrings}</p>`;
  const takes = row.count === 1 ? C.takesOne : fmt(C.takesMany, { n: row.count });
  return html`<div class="chg-back"><p class="fxp-help" id="e-chg-takes">${takes}</p><button type="button" class="btn sm" data-chg="back:${row.index}" aria-describedby="e-chg-takes"${busy || locked ? html` aria-disabled="true"` : ''}>${busy ? C.goingBack : C.goBack}</button></div>`;
}

const placeView = (place) => (place ? html`<span class="chg-place"><q>${place.quote}</q>${place.more ? html` <span>${place.more}</span>` : ''}</span>` : '');

const playView = (row, on) => html`<button type="button" class="btn sm chg-play" data-chg="play:${row.index}" aria-label="${on ? C.stop : fmt(C.playPlace, { quote: row.place.quote })}">${on ? C.stop : C.play}</button>`;

function rowView(row, { open, detail, busy, locked, playing }) {
  const on = open === row.index;
  return html`<li class="chg-row${row.applied ? '' : ' off'}${on ? ' on' : ''}"><button type="button" class="chg-open" data-chg="open:${row.index}" aria-expanded="${on ? 'true' : 'false'}"><b class="chg-what">${row.what}</b>${row.applied ? '' : html`<span class="chg-stamp">${C.takenBack}</span>`}${placeView(row.place)}<span class="chg-meta">${[row.who, row.when].filter(Boolean).join(', ')}</span></button>${row.play ? playView(row, playing === row.index) : ''}${on ? html`<div class="chg-detail">${row.why ? html`<p class="chg-why">${row.why}</p>` : ''}${wordsView(detail)}${backView(row, { busy, locked })}</div>` : ''}</li>`;
}

/** rows: rowsOf(); open: the number of the opened step or null; playing: the step whose place plays now, or null; say: { text, bad } or null. */
export function changesPanel({ rows, open = null, detail = null, say = null, busy = false, locked = false, playing = null }) {
  const list = rows.length
    ? html`<p class="fxp-help">${C.since}</p><ol class="chg-list">${rows.map((r) => rowView(r, { open, detail, busy, locked, playing }))}</ol>`
    : html`<p class="fxp-help">${C.empty}</p>`;
  return html`<section class="fxp chg" aria-labelledby="e-chg-title"><div class="fxp-head"><h2 id="e-chg-title" tabindex="-1">${C.title}</h2><button type="button" class="btn sm" data-chg="close">${C.close}</button></div>${say ? html`<p class="say${say.bad ? ' bad' : ''}">${say.text}</p>` : ''}${list}</section>`;
}
