// App v5 P1D (PR D4): "Show this line as". Pure: every look as a tile with a real preview frame (the Text card is drawn from
// the line), its name, what it is best for, its time ("ready", "about 1 min", "no history yet") and an In use badge. Paper
// drawing comes last, "Pick by hand". A look that cannot be made stays visible, dimmed, with its reason AND Fix as text.
import { html } from '../../core/html.js';
import { linked } from '../../ui/text-links.js';
import { STRINGS } from '../../strings/en.js';
import { offAttr } from './off.js';
import { previewTag } from './preview.view.js';

const M = STRINGS.make;

function tileFrame(t, lang) {
  const inner = t.card
    ? html`<span class="mk-txt sm"><span${lang ? html` lang="${lang}"` : ''}>${t.cardText}</span></span>`
    : t.img ? html`<img src="${t.img}" alt="" loading="lazy" decoding="async">` : html`<span class="mk-noimg"></span>`;
  const use = t.inUse ? html`<span class="mk-use">${M.inUse}</span>` : ''; // on the frame, so a long name never squeezes it
  const est = t.dim ? '' : html`<span class="mk-est${t.available === null ? ' unk' : ''}">${t.est}</span>`; // a look that cannot be made has no time to show
  return html`<span class="fr mk-tfr lk-${t.key}">${inner}${est}${use}</span>`;
}

function tileView(t, { lang, busy, back }) {
  const why = t.reason || t.fix
    ? html`<p class="mk-off">${t.reason}${t.fix ? html` <span class="mk-fix"><b>${M.state.fix}</b> ${linked(t.fix, { back })}</span>` : ''}</p>` : '';
  return html`<li class="mk-opt${t.inUse ? ' on' : ''}${t.dim ? ' dim' : ''}"><button type="button" class="mk-tile" data-look="${t.key}" aria-pressed="${t.inUse ? 'true' : 'false'}"${offAttr(t.disabled, busy)}>${tileFrame(t, lang)}<span class="mk-nm"><span>${t.label}</span>${previewTag(t.previewOnly)}</span><span class="mk-ds">${t.byHand ? html`<span class="mk-hand">${M.pickByHand}</span>` : t.use}</span></button>${why}</li>`;
}

/** tiles = optionTiles(); ui = { lang, busy (a change is on its way), back (core/return-target.js: where a Settings link brings him back to) }. */
export const optionsView = (tiles, { lang = '', busy = false, back = null } = {}) => html`<ul class="mk-opts">${tiles.map((t) => tileView(t, { lang, busy, back }))}</ul>`;
