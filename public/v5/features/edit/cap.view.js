// Captions on the Edit screen (pure views): the "On screen" row of a sentence, the slip in his words, and the Captions panel.
import { html } from '../../core/html.js';
import { CS } from '../../strings/en.capsound.js';
import { fmt } from '../../strings/en.js';
import { LOOK_STYLES, MAX_SHIFT, SIZES, shiftWords } from './cap.model.js';
import { sampleView } from './cap.sample.js';
import { hasHindiLetters } from './capfx/preview.js';
import { placeView } from './controls.view.js';

const PENCIL = html`<svg class="cap-pencil" viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path d="M2.5 13.5l.8-3.2 7.4-7.4 2.4 2.4-7.4 7.4z M9.4 4.2l2.4 2.4" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg>`;

/** The slip after a sentence whose caption is not what he says: { kind, text } of slipsOf(). A press opens the sentence with the field ready. */
export const captionSlip = (slip, k) => html` <button type="button" class="capslip is-${slip.kind}" data-capline="${k}">${PENCIL}${slip.text}</button>`;

/** Laid out by its own width (capsound.css): a panel beside his text takes from it, whatever the window has. */
const rowView = (inner) => html`<div class="capline"><div class="cap-row">${inner}</div></div>`;

/**
 * The first row of the dock of a sentence. row: captionRows(); hand: the video has a caption list made by hand; locked: a draft of an older version.
 * The field holds what is saved: what he is typing is put back into it by capsound.route.js, so the words around it are not drawn again for it.
 */
export function onScreenView(row, { hand = false, locked = false } = {}) {
  if (!row) return '';
  if (hand || locked) return hand ? rowView(html`<span class="sh">${CS.onScreen}</span><p class="cap-help">${CS.handLocked}</p>`) : '';
  const back = row.mark !== undefined ? html`<button type="button" class="btn sm" id="e-cap-back" data-cs="back">${CS.putBack}</button>` : '';
  if (row.hide) return rowView(html`<span class="sh">${CS.onScreen}</span><p>${CS.hidden}</p><div class="cap-acts"><button type="button" class="btn sm" id="e-cap-hide" data-cs="hide">${CS.show}</button></div>`);
  const shift = row.shift ?? 0;
  const none = !row.text; // nobody understood him there: nothing to hide or to move
  const held = (limit) => (shift === limit ? html` aria-disabled="true"` : '');
  const move = html`<span class="cap-move" role="group" aria-label="${CS.when}"><button type="button" class="btn sm" id="e-cap-earlier" data-cs="earlier"${held(-MAX_SHIFT)}>${CS.earlier}</button><button type="button" class="btn sm" id="e-cap-later" data-cs="later"${held(MAX_SHIFT)}>${CS.later}</button></span>`;
  return rowView(html`<label class="sh" for="e-cap-text">${CS.onScreen}</label>
<textarea id="e-cap-text" rows="2" maxlength="400" spellcheck="false" aria-label="${CS.onScreenField}" aria-describedby="e-cap-help" data-guarded data-cap-row="${row.id}">${row.text}</textarea>
<div class="cap-acts"><button type="button" class="btn sm k" id="e-cap-save" data-cs="save"${row.check ? '' : html` hidden`}>${row.check ? CS.keep : CS.save}</button>${back}${none ? '' : html`<button type="button" class="btn sm" id="e-cap-hide" data-cs="hide">${CS.hide}</button>${move}`}</div>
<p class="cap-help${row.check ? ' warn' : ''}" id="e-cap-help">${row.check ? CS.checkWhy : none ? CS.nothingYet : html`${fmt(CS.shows, { how: shiftWords(shift) })}<span class="cap-voice"> ${CS.voiceStays}</span>`}</p>`);
}

/** The line of the Captions slip under the player: "Bold yellow, auto place". */
export function captionsLine(look, place) {
  if (look.hand) return CS.handLine;
  const size = look.sizeName === 'made' ? '' : CS.sizeLine[look.sizeName] ?? CS.sizeLine.own;
  return [look.moving ? CS.movingLine : CS.looks[look.look], CS.placeLine[place], size].filter(Boolean).join(', ');
}

const looksView = (look, sample) => html`<div class="cap-looks" role="group" aria-label="${CS.lookTitle}">${Object.entries(LOOK_STYLES).map(([key, style]) => {
  const on = look.look === key && !look.moving;
  return html`<button type="button" class="cap-look" data-cap="${key}" aria-pressed="${on ? 'true' : 'false'}">${sampleView({ ...sample, look: { ...look, style } })}<span class="nm">${CS.looks[key]}</span></button>`;
})}</div>`;

const changedView = (rows) => {
  const mine = rows.filter((r) => r.check || r.hide || r.mark !== undefined).sort((a, b) => Number(Boolean(b.check)) - Number(Boolean(a.check)));
  if (!mine.length) return html`<p class="fxp-help">${CS.noneChanged}</p>`;
  return html`<ul class="cap-list">${mine.map((r) => html`<li>${r.check ? html`<b class="cap-check">${CS.slipCheck}</b>` : ''}<button type="button" class="cap-go" data-capline="${r.k}" aria-label="${fmt(CS.goTo, { text: r.hide ? r.said : r.text })}">${r.hide ? html`<s>${r.said}</s> <span>${CS.slipHide}</span>` : r.text}</button></li>`)}</ul>`;
};

const unusedView = (unused) => (unused.length ? html`<h3 class="fxp-pack">${CS.unusedTitle}</h3><p class="fxp-help">${CS.unusedWhy}</p><ul class="cap-list">${unused.map((u) => html`<li><span>${u.text || CS.slipHide}</span><button type="button" class="btn sm" data-cs="drop:${u.lineId}" aria-label="${fmt(CS.dropOf, { text: u.text || CS.slipHide })}">${CS.drop}</button></li>`)}</ul>` : '');

/** The whole Captions panel. sample: { words, spot, still, measure } for the prints; keep: the "for your next video" part (keep.view.js). */
export function captionsPanel({ look, place, rows, unused = [], sample, keep = '' }) {
  if (look.hand) return html`<p class="fxp-note">${CS.handMade}</p><div class="fxp-acts"><button type="button" class="btn" data-cs="voice">${CS.fromVoice}</button></div><p class="fxp-help">${CS.fromVoiceWhy}</p>`;
  return html`${look.moving ? html`<p class="fxp-note">${CS.moving}</p>` : ''}${looksView(look, sample)}${look.crowded?.includes(look.style) ? html`<p class="fxp-help">${CS.roomKeeps}</p>` : ''}${hasHindiLetters(rows.map((r) => r.text)) ? html`<p class="fxp-help">${CS.hindiKeeps}</p>` : ''}
<div class="fxp-c"><p class="lb">${CS.sizeTitle}</p><div class="fxp-ops" role="group" aria-label="${CS.sizeTitle}">${SIZES.map((s) => html`<button type="button" class="fxp-op" data-cs="size:${s}" aria-pressed="${look.sizeName === s ? 'true' : 'false'}">${CS.sizes[s]}</button>`)}</div></div>
${placeView(place)}
<h3 class="fxp-pack">${CS.changedTitle}</h3>${changedView(rows)}${unusedView(unused)}${keep}`;
}
