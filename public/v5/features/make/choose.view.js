// Polish round: the three ways as paper prints. Pure: chooseCards() and the open way in, markup out. The presses are the ones of
// the row above a video that has something made: the same start panel opens, or the Record screen.
import { html } from '../../core/html.js';
import { linked } from '../../ui/text-links.js';
import { WAYS as W } from '../../strings/en.make-ways.js';

const cls = (black) => `btn${black ? ' k' : ''}`;

/** While a way is open its panel holds the next step, so no card button stays black. */
function pressView(c, open) {
  const black = c.main && !open;
  if (c.lead) return html`<a class="${cls(black)}" href="${c.lead.href}">${c.lead.label}</a>`;
  if (c.href) return html`<a class="${cls(black)}" href="${c.href}">${c.go}</a>`;
  if (c.act) return html`<button type="button" class="${cls(black)}" data-start="${c.act}" aria-expanded="${open === c.act ? 'true' : 'false'}" aria-controls="ms-body">${c.go}</button>`;
  return '';
}

const cardView = (c, open) => html`<li class="mk-way w-${c.key}${c.fits ? ' fits' : ''}${open && open === c.act ? ' on' : ''}"><figure class="mk-way-pic"><img src="${c.img}" alt="" decoding="async"></figure><div class="mk-way-say"><h3>${c.name}</h3>${c.fits ? html`<p class="mk-way-fits">${W.fits}</p>` : ''}<p>${c.what}</p>${c.stop ? html`<p class="mk-way-stop">${linked(c.stop)}</p>` : html`<p class="mk-way-cost">${c.cost}</p>`}</div><div class="mk-way-go">${pressView(c, open)}</div></li>`;

/** A way the app itself cannot set up: no picture and no promise, just its name and what it needs. */
const smallView = (c) => html`<li class="mk-way w-${c.key} small"><div class="mk-way-say"><h3>${c.name}</h3><p class="mk-way-stop">${linked(c.stop)} <span class="mk-fix">${c.needs}</span></p></div></li>`;

export const chooseView = (cards, open = '') => html`<ul class="mk-ways">${cards.map((c) => (c.needs ? smallView(c) : cardView(c, open)))}</ul>`;
