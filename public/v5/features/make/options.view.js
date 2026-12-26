// App v5 P1D (PR D4): "Show this line as". Pure: every look as a tile with a real preview frame (the Text card is drawn from
// the line), its name, what it is best for, its time ("ready", "about 1 min", "no history yet") and an In use badge. Paper
// drawing comes last, "Pick by hand". Looks he can use come first; one that cannot be made waits in the "Not ready yet" list under them
// (not-ready.view.js), off, with its reason AND Fix as text.
import { html } from '../../core/html.js';
import { linked } from '../../ui/text-links.js';
import { STRINGS } from '../../strings/en.js';
import { offAttr } from './off.js';
import { previewTag } from './preview.view.js';
import { notReadyView } from './not-ready.view.js';
import { stillOfClip } from './board.view.js';

const M = STRINGS.make;

function tileFrame(t, lang) {
  const inner = t.card
    ? html`<span class="mk-txt sm"><span${lang ? html` lang="${lang}"` : ''}>${t.cardText}</span></span>`
    : t.video ? stillOfClip(t.video)
      : t.img ? html`<img src="${t.img}" alt="" loading="lazy" decoding="async">` : html`<span class="mk-noimg"></span>`;
  const use = t.inUse ? html`<span class="mk-use">${M.inUse}</span>` : ''; // on the frame, so a long name never squeezes it
  const est = t.dim ? '' : html`<span class="mk-est${t.available === null ? ' unk' : ''}">${t.est}</span>`; // a look that cannot be made has no time to show
  return html`<span class="fr mk-tfr lk-${t.key}">${inner}${est}${use}</span>`;
}

function tileView(t, { lang, busy, back }) {
  const why = t.dim && (t.reason || t.fix) // the look this line uses now, and it cannot be made: it says so where it stands
    ? html`<p class="mk-off">${t.reason}${t.fix ? html` <span class="mk-fix"><b>${M.state.fix}</b> ${linked(t.fix, { back })}</span>` : ''}</p>` : '';
  return html`<li class="mk-opt${t.inUse ? ' on' : ''}${t.dim ? ' dim' : ''}"><button type="button" class="mk-tile" data-look="${t.key}" aria-pressed="${t.inUse ? 'true' : 'false'}"${offAttr(t.disabled, busy)}>${tileFrame(t, lang)}<span class="mk-nm"><span>${t.label}</span>${previewTag(t.previewOnly)}</span><span class="mk-ds">${t.byHand ? html`<span class="mk-hand">${M.pickByHand}</span>` : t.use}</span></button>${why}</li>`;
}

/** A look in the "Not ready yet" list: its off button with a small picture, or (not checked: it is among the tiles above) its name. */
const waitingLook = (t) => (t.dim
  ? html`<button type="button" class="mk-nrb" data-look="${t.key}" aria-pressed="false"${offAttr(true)}><span class="mk-th lk-${t.key}">${thumb(t)}</span><span>${t.label}</span>${previewTag(t.previewOnly)}</button>`
  : html`<b class="mk-nrn">${t.label}</b>`);

/** A tile's small picture: the clip itself where the line has one. */
const thumb = (t) => (t.video ? stillOfClip(t.video) : t.img ? html`<img src="${t.img}" alt="" loading="lazy" decoding="async">` : html`<span class="mk-mini">${STRINGS.looks.text.sampleMark}</span>`);

/** tiles = optionTiles(); ui = { lang, busy (a change is on its way), back (core/return-target.js: where a Settings link brings him back to) }. */
export function optionsView(tiles, { lang = '', busy = false, back = null } = {}) {
  const waits = (t) => t.dim && !t.inUse;
  const usable = tiles.filter((t) => !waits(t));
  const why = tiles.filter((t) => waits(t) || (!t.dim && t.reason)); // a look that was not checked can still be pressed: only its reason is in the list
  const few = usable.length < 4 ? ' few' : ''; // fewer looks, bigger pictures
  return html`<ul class="mk-opts${few}">${usable.map((t) => tileView(t, { lang, busy, back }))}</ul>${notReadyView(why, waitingLook, { back })}`;
}
