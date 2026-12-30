// UI3 step 9: the Picture posts list as markup. Pure: model in, markup out (core/html.js escapes every value). No style attributes: css/picture.css.
import { html } from '../../core/html.js';
import { PIC } from '../../strings/en.pictures.js';
import { fmt } from '../../strings/en.js';
import { LIMITS } from '../../../v2/features/posts/posts.api.js';

const L = PIC.list;

function headView(model = null) {
  const note = model && !model.empty
    ? [model.total === 1 ? L.countOne : fmt(L.count, { n: model.total }), model.waiting ? (model.waiting === 1 ? L.waitingOne : fmt(L.waiting, { n: model.waiting })) : ''].filter(Boolean).join(', ')
    : '';
  return html`<div class="pic-head"><h1 class="sec">${PIC.title}${note ? html` <span>${note}</span>` : ''}</h1><a class="btn y pic-newbtn" href="#/pictures/new" data-focus="new">${L.make}</a></div>`;
}

const thumbView = (r) => (r.thumb
  ? html`<span class="pic-thumb-box"><img src="${r.thumb}" alt="" loading="lazy" decoding="async"></span>`
  : html`<span class="pic-thumb-box"><span class="pic-thumb-none"></span></span>`);

/** One row with its one next step: the link covers the whole row. */
const rowView = (r) => html`<li class="pic-row">${thumbView(r)}<h3 class="pic-name"${r.lang ? html` lang="${r.lang}"` : ''}>${r.title}</h3>
<div class="pic-m"><span class="chip ${r.tone}">${r.word}</span><span>${r.countText}</span>${r.line ? html`<span class="pic-line">${r.line}</span>` : ''}</div>
<a class="pic-go" href="${r.href}" data-focus="open:${r.id}">${r.action}<span class="sr">: ${r.title}</span></a></li>`;

/** One part of the list under its heading. */
const groupView = (g) => html`<section class="pic-group" aria-labelledby="pic-g-${g.key}"><h2 class="pic-group-h" id="pic-g-${g.key}">${g.title} <span>${g.rows.length}</span></h2><ul class="pic-rows">${g.rows.map(rowView)}</ul></section>`;

/** The screen for a read list. */
export function listView(model, daily = '') {
  if (model.empty) return html`<div class="wrap pic-page">${headView()}<div class="board-state"><span>${L.empty}</span><span class="muted">${L.emptyHelp}</span></div>${daily}</div>`;
  const cap = model.capped ? html`<p class="pic-cap muted">${fmt(L.capped, { n: LIMITS.listCap })}</p>` : '';
  return html`<div class="wrap pic-page">${headView(model)}${model.groups.map(groupView)}${cap}${daily}</div>`;
}

/** Until the first answer. */
export const listLoading = () => html`<div class="wrap pic-page" aria-busy="true">${headView()}<p class="muted" role="status">${PIC.opening}</p></div>`;

/** The reading failed: the reason and Try again (it reads again only when he presses it). */
export const listError = (why) => html`<div class="wrap pic-page">${headView()}<div class="board-state" role="alert"><span>${fmt(PIC.loadFailed, { why })}</span><button type="button" class="btn sm" data-act="retry">${PIC.retry}</button></div></div>`;
