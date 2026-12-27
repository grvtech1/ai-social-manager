// A real photo or his own picture on a slide, as markup: the two buttons that stand with the slides, and the sheet they open (a native dialog, so what he
// typed stays while the page behind is drawn again). Pure: the state and the post in, markup out; no style attributes, every word escaped.
import { html } from '../../core/html.js';
import { fmt } from '../../strings/en.js';
import { MORE } from '../../strings/en.pictures-more.js';
import { CREDIT_MAX, HEADING_MAX, afterChoices, afterOf, captionMax, fullReason } from './photo.model.js';

const P = MORE.photo;

/** Under the row of slides. `doc` = the post as he has it. */
export function photoRow(st, doc) {
  const full = fullReason(doc);
  const say = st.open ? '' : st.error || st.say;
  const line = st.busy && !st.open ? P.getting : say;
  const button = (way, text) => html`<button type="button" class="btn" data-photo-open="${way}" data-focus="photo-${way}"${full ? html` disabled` : ''}>${text}</button>`;
  return html`<section class="pic-more" aria-labelledby="pic-photo-h"><h2 id="pic-photo-h" class="pic-h">${P.title}</h2><div class="pic-more-acts">${button('real', P.openReal)}${button('own', P.openOwn)}</div>${full ? html`<p class="muted pic-help">${full}</p>` : ''}<p class="pic-more-say${!st.open && st.error ? ' is-no' : ''}" role="status">${line}</p></section>`;
}

const textField = (name, label, value, max, help = '') => html`<label class="pic-lab" for="pic-ph-${name}">${label}</label><input class="pic-in" type="text" id="pic-ph-${name}" data-field="${name}" data-focus="ph-${name}" maxlength="${max}" autocomplete="off" value="${value}">${help ? html`<p class="muted pic-help">${help}</p>` : ''}`;

/** Where the slide goes and the two lines on it. */
function slideFieldsView(st, { doc, raw, at }) {
  const picked = afterOf(doc, st.picked, at);
  const options = afterChoices(doc).map((c) => html`<option value="${c.value}"${c.value === picked ? html` selected` : ''}>${c.label}</option>`);
  return html`<label class="pic-lab" for="pic-ph-after">${P.where}</label><select class="pic-in" id="pic-ph-after" data-pick="picked" data-focus="ph-after">${options}</select>
${textField('heading', P.heading, st.heading, HEADING_MAX)}${textField('line', P.line, st.line, captionMax(raw))}`;
}

function resultView(row, i, { st, cover }) {
  const off = st.busy ? html` disabled` : '';
  const button = (use, text) => html`<button type="button" class="btn sm" data-photo-use="${use}" data-row="${i}" data-focus="use-${use}-${i}"${st.busy === `${use}:${i}` ? html` aria-busy="true"` : ''}${off}>${st.busy === `${use}:${i}` ? P.adding : text}</button>`;
  return html`<li class="pic-ph-row">${row.thumb ? html`<img src="${row.thumb}" alt="${row.name}" decoding="async">` : html`<span class="pic-ph-none">${P.noPreview}</span>`}
<p class="pic-ph-credit">${row.credit}</p>${row.restrictions ? html`<p class="muted pic-help">${fmt(P.careful, { what: row.restrictions })}</p>` : ''}
<div class="pic-ph-acts">${cover ? button('cover', P.cover) : ''}${button('slide', P.slide)}${row.page ? html`<a class="link" href="${row.page}" target="_blank" rel="noopener noreferrer">${P.page}<span class="sr">: ${row.name}</span></a>` : ''}</div></li>`;
}

function realView(st, ctx) {
  const results = st.rows === null ? '' : st.rows.length
    ? html`${slideFieldsView(st, ctx)}<p class="muted pic-help">${P.free}</p><ul class="pic-ph-rows">${st.rows.map((r, i) => resultView(r, i, { st, cover: Boolean(ctx.raw?.coverPhoto) }))}</ul>`
    : html`<p class="pic-more-say">${P.none}</p>`;
  return html`<p class="pic-note">${P.warn}</p>${textField('q', P.q, st.q, 100)}
<button type="button" class="btn k" data-photo-search data-focus="ph-search"${st.searching || st.busy ? html` disabled` : ''}>${st.searching ? P.searching : P.search}</button>${results}`;
}

const radio = (name, value, label, on) => html`<label class="pic-radio"><input type="radio" name="pic-ph-${name}" value="${value}" data-pick="${name}" data-focus="ph-${name}-${value}"${on ? html` checked` : ''}><span>${label}</span></label>`;
const tick = (name, label, on) => html`<label class="pic-tick"><input type="checkbox" data-tick="${name}" data-focus="ph-${name}"${on ? html` checked` : ''}><span>${label}</span></label>`;

function ownView(st, ctx) {
  const name = st.file ? (st.file.name && st.file.name !== 'image.png' ? st.file.name : P.pasted) : '';
  const promise = st.kind === 'photo'
    ? html`${textField('credit', P.credit, st.credit, CREDIT_MAX, P.creditHelp)}<label class="pic-lab" for="pic-ph-usage">${P.usage}</label><select class="pic-in" id="pic-ph-usage" data-pick="usage" data-focus="ph-usage">${[['owned', P.usageOwned], ['cc', P.usageCc], ['licensed', P.usageLicensed]].map(([v, t]) => html`<option value="${v}"${st.usage === v ? html` selected` : ''}>${t}</option>`)}</select>${tick('rights', P.rights, st.rights)}`
    : tick('tick', P.tick, st.tick);
  return html`<label class="pic-lab" for="pic-ph-file">${P.file}</label><input class="pic-in" type="file" id="pic-ph-file" accept="image/png,image/jpeg" data-photo-file><p class="muted pic-help">${P.paste}</p>
${name ? html`<div class="pic-ph-picked"><img data-photo-preview alt=""><p>${fmt(P.picked, { name })}</p></div>` : ''}
<fieldset class="pic-radios"><legend class="pic-lab">${P.what}</legend>${radio('kind', 'screenshot', P.screen, st.kind === 'screenshot')}${radio('kind', 'photo', P.real, st.kind === 'photo')}</fieldset>
${promise}${slideFieldsView(st, ctx)}
<button type="button" class="btn k" data-photo-add data-focus="ph-add"${st.busy ? html` disabled aria-busy="true"` : ''}>${st.busy === 'own' ? P.adding : P.add}</button>`;
}

/** The inside of the sheet. `ctx` = { doc, raw, at } */
export function photoSheet(st, ctx) {
  const real = st.way === 'real';
  return html`<h2 id="pic-ph-h">${real ? P.realTitle : P.ownTitle}</h2>${real ? realView(st, ctx) : ownView(st, ctx)}
${st.busy ? html`<p class="pic-more-say" role="status">${P.slow}</p>` : ''}${st.error ? html`<p class="pic-more-say is-no" role="alert">${st.error}</p>` : ''}
<div class="pic-dlg-acts"><button type="button" class="btn" data-photo-close data-focus="ph-close">${P.close}</button></div>`;
}
