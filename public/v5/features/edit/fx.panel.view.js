// The effects panel: choose (a small library of contact prints), adjust (the recipe's controls) and copy to other words.
// Pure: fx.route.js gives it what to show and wires the presses.
import { html } from '../../core/html.js';
import { kept } from '../../core/kept.js';
import { FX, fill } from '../../strings/en.effects.js';
import { nameOf, wordsText } from './fx.model.js';
import { controlsView } from './fx.controls.view.js';

const PACKS = Object.freeze(['camera', 'joins', 'marks', 'page', 'him']);
export const stripOf = (id) => kept(`/v5/features/edit/fx-strips/${id}.webp`);

/** The words of these sentences as buttons; the chosen run is pressed. */
export function wordPicker(doc, lines, chosen, how) {
  const inside = (i) => Boolean(chosen) && i >= chosen.from && i <= chosen.to;
  return html`<div class="fxp-words" role="group" aria-label="${how}"><p class="fxp-help">${how}</p>${lines.map((line) => html`<p>${line.words.filter((i) => !doc.words[i].cut && !doc.words[i].est)
    .map((i) => html`<button type="button" class="fxp-word" data-fx-word="${i}" aria-pressed="${inside(i) ? 'true' : 'false'}">${doc.words[i].text}</button> `)}</p>`)}</div>`;
}

// a card that asks for its web page is not off: pressing it opens the two fields
const why = (item) => (item.asks
  ? html`<p class="fxc-next" id="fxr-${item.id}">${item.id === 'page' || item.id === 'wallpage' ? FX.web.askPage : FX.web.askMarks}</p>`
  : item.reason ? html`<p class="fxc-why" id="fxr-${item.id}">${item.reason}</p>` : '');
const state = (item) => (item.asks ? html` data-fx-asks aria-describedby="fxr-${item.id}"` : item.reason ? html` aria-disabled="true" aria-describedby="fxr-${item.id}"` : '');
const card = (item) => html`<li class="fxc${item.reason && !item.asks ? ' off' : ''}"><button type="button" data-fx-lib="${item.id}"${state(item)}><img src="${stripOf(item.id)}" alt="" width="162" height="93" decoding="async"><span class="nm">${nameOf(item.id)}</span><span class="does">${FX.effects[item.id]?.does ?? ''}</span></button>
${why(item)}${Number.isInteger(item.place) ? html`<button type="button" class="btn sm" data-fx-place="${item.place}">${FX.usePlace}</button>` : ''}</li>`;

const looksView = (looks) => (looks.length ? html`<h3 class="fxp-pack">${FX.looks}</h3><ul class="fxp-looks">${looks.map((look) => html`<li><button type="button" class="fxp-look" data-fx-look="${look.id}"><b>${look.name}</b> <span>${nameOf(look.effect)}</span></button><button type="button" class="link" data-fx-unlook="${look.id}" aria-label="${fill(FX.lookRemove, { name: look.name })}">${FX.lookDelete}</button></li>`)}</ul>` : '');

/** items: [{ id, pack, reason, place }] in recipe order. */
export function libraryView(items, looks = []) {
  return html`${looksView(looks)}${PACKS.map((pack) => {
    const mine = items.filter((item) => item.pack === pack);
    return mine.length ? html`<h3 class="fxp-pack">${FX.packs[pack]}</h3><ul class="fxp-lib">${mine.map(card)}</ul>` : '';
  })}`;
}

const siblingsView = (siblings, id) => html`<div class="fxp-sibs">${siblings.length > 1 ? siblings.map((e) => html`<button type="button" class="fxp-sib" data-fx="${e.id}" aria-pressed="${e.id === id ? 'true' : 'false'}">${nameOf(e.effect)}</button>`) : ''}<button type="button" class="link" data-fx-do="another">${FX.addAnother}</button></div>`;

const saveView = (naming, name) => (naming
  ? html`<div class="fxp-save"><label class="lb" for="fxc-look">${FX.lookName}</label><input type="text" id="fxc-look" data-fx-lookname maxlength="40" value="${name}" autocomplete="off"><button type="button" class="btn sm k" data-fx-do="save">${FX.save}</button><button type="button" class="btn sm" data-fx-do="nosave">${FX.cancel}</button></div>`
  : html`<button type="button" class="link" data-fx-do="name">${FX.saveLook}</button>`);

/** e: the effect; recipe: null for an effect of a newer app (then it can only be moved and removed). */
export function adjustView({ e, recipe, values, note, left = false, section = false, noLive = false, oneStill = false, rough = false, moves = false, siblings, playing, fine, wordsSeconds, naming, lookName, canEarlier, canLater, page = '' }) {
  const move = (way, can, text) => html`<button type="button" class="btn sm" data-fx-move="${way}"${can ? '' : html` aria-disabled="true"`}>${text}</button>`;
  // Play it is off where there is nothing to see, and says where the reason stands
  const why = noLive ? 'fxp-live' : left ? 'fxp-why' : '';
  return html`${siblingsView(siblings, e.id)}
${note ? html`<p class="fxp-note"${left ? html` id="fxp-why"` : ''}><b>${left ? FX.leftTag : FX.lookHere}.</b> ${note}</p>` : ''}
${section ? html`<p class="fxp-note">${FX.onlySection} <button type="button" class="btn sm" data-fx-do="section">${FX.showSection}</button></p>` : ''}
${recipe ? html`<div class="fxp-controls">${controlsView(recipe, values, { fine, wordsSeconds, page })}</div>
<div class="fxp-acts"><button type="button" class="btn k" data-fx-do="play"${why ? html` aria-disabled="true" aria-describedby="${why}"` : ''}>${playing ? FX.stop : FX.playIt}</button><button type="button" class="btn sm" data-fx-do="copy">${FX.copy}</button></div>` : ''}
${oneStill ? html`<p class="fxp-help">${FX.oneStill}</p>` : ''}${rough ? html`<p class="fxp-help">${FX.roughStill}</p>` : ''}${moves ? html`<p class="fxp-help">${FX.stampPlace}</p>` : ''}
<div class="fxp-acts">${move('-1', canEarlier, FX.moveEarlier)}${move('1', canLater, FX.moveLater)}</div>
<div class="fxp-acts fxp-end">${recipe ? saveView(naming, lookName) : ''}<button type="button" class="link fxp-remove" data-fx-do="remove">${FX.remove}</button></div>`;
}

/** Copy to other words: the words of the video, and the button that puts the same effect there. */
export const copyView = (doc, chosen, ready) => html`${wordPicker(doc, doc.lines.filter((l) => l.kind === 'kept'), chosen, FX.copyHow)}<div class="fxp-acts"><button type="button" class="btn k" data-fx-do="copyhere"${ready ? '' : html` aria-disabled="true"`}>${FX.copyHere}</button><button type="button" class="btn sm" data-fx-do="back">${FX.cancel}</button></div>`;

/**
 * The whole panel. p = { title, words (what it is on), picker (markup or ''), body (markup), say, live: why there is no
 * live picture, off: effects are off in Settings }. `say` is read out from the page's own live line (#e-fxsay), which a
 * redraw does not replace.
 */
export function panelView({ title, on, picker = '', body = '', say = '', sameLabel = '', live = '', off = false }) {
  return html`<section class="fxp" aria-label="${FX.tab}"><div class="fxp-head"><h2 tabindex="-1">${title}</h2><button type="button" class="btn sm" data-fx-do="close">${FX.close}</button></div>
${on ? html`<p class="fxp-on">${FX.on} <q>${on}</q></p>` : ''}${off ? html`<p class="fxp-note">${FX.off}</p>` : ''}${live ? html`<p class="fxp-note" id="fxp-live">${live}</p>` : ''}<p class="fxp-say">${say}</p>${picker}${body}${sameLabel ? html`<p class="fxp-same">${sameLabel}</p>` : ''}</section>`;
}

export const onWords = (doc, target) => (target ? wordsText(doc, target.firstWord, target.lastWord) : '');
