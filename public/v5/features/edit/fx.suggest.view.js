// The slips of "Suggest places": one torn slip each, with the effect's small picture, his words, what the app saw, and
// See it, Add, No thanks. Pure: fx.suggest.js gives it the list.
import { html } from '../../core/html.js';
import { FX, fill } from '../../strings/en.effects.js';
import { nameOf } from './fx.model.js';
import { stripOf } from './fx.panel.view.js';

const act = (what, effect, text, extra = '', off = '') => html`<button type="button" class="${extra}" data-fx-slip="${what}" data-of="${effect}"${off ? html` aria-disabled="true" aria-describedby="${off}"` : ''}>${text}</button>`;

const slip = (s, seeing, noLive) => html`<li class="fxs"><img src="${stripOf(s.effect)}" alt="" width="162" height="93" decoding="async"><p class="fxs-words"><b>${nameOf(s.effect)}</b> <q>${s.words}</q></p><p class="fxs-why">${s.reason}</p>
<div class="fxp-acts">${act('see', s.effect, seeing === s.key ? FX.stop : FX.seeIt, 'btn sm', noLive ? 'fxp-live' : '')}${act('add', s.effect, FX.slipAdd, 'btn sm k')}${act('no', s.effect, FX.noThanks, 'link')}</div></li>`;

/** list: null while it is worked out; have: effects the video holds already. */
export function suggestView({ list, have = 0, seeing = null, noLive = false, failed = false }) {
  if (failed) return html`<p class="fxp-help">${FX.suggestFailed}</p><button type="button" class="btn sm" data-fx-do="suggestretry">${FX.tryAgain}</button>`;
  if (!list) return html`<p class="fxp-help">${FX.loading}</p>`;
  if (!list.length) return html`<p class="fxp-help">${FX.suggestNone}${have ? ` ${fill(FX.suggestHave, { n: have })}` : ''}</p>`;
  return html`<p class="fxp-help">${FX.suggestHow}</p><ol class="fxs-list">${list.map((s) => slip(s, seeing, noLive))}</ol>`;
}

/** The button that opens it (the Effects tab, and above the library). */
export const suggestButton = () => html`<button type="button" class="btn sm fxs-open" data-fx-suggest>${FX.suggest}</button>`;
