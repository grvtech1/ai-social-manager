// QC single tick (9 Nov 2026): the failing checks in the Checks tab and his one tick. Markup only, escaped, from the model
// of qc-accept.model.js. A hard check says what was found, how to fix it and why no tick is offered; the taste checks say
// what was measured and where (a chip plays from that moment), then ONE box covers them all for this version.
import { html } from '../../core/dom.js';
import { STRINGS } from '../../strings/en.js';
import { icon, attr, fmt, plural } from '../../ui/button.js';

const T = STRINGS.videos.accept;
const at = (x, chip) => (x.chips.length ? html`<span class="warn-at">${x.chips.map(chip)}</span>` : '');
const hardItem = (chip) => (x) => html`<li>${at(x, chip)}<span><strong>${x.label}</strong> ${x.detail}${x.fix ? html`<br>${fmt(T.how, { fix: x.fix })}` : ''}<br><span class="vd-hint">${fmt(T.noTick, { why: x.why })}</span></span></li>`;
const tasteItem = (chip) => (x) => html`<li>${at(x, chip)}<span><strong>${x.label}</strong> ${x.detail}${x.fix ? html` <span class="vd-hint">${fmt(T.suggest, { fix: x.fix })}</span>` : ''}</span></li>`;
const note = (text) => html`<p class="cg-h"><span class="cg-warn">${icon('alert')}</span>${text}</p>`;

function staleNote(a) {
  if (a.staleTick) return note(T.staleTick);
  return a.stale ? note(fmt(T.stale, { when: a.stale.when })) : '';
}

/** The failing checks before approval: hard ones first, then the taste ones and the one box (or why there is no box yet). */
export function acceptHtml(a, { chip }) {
  if (!a || (!a.hard.length && !a.taste.length)) return a ? staleNote(a) : '';
  const hard = a.hard.length ? html`<section class="checkgroup"><p class="cg-h"><span class="cg-bad">${icon('x')}</span>${plural(a.hard.length, T.hardHead)}</p><ul class="warnlist">${a.hard.map(hardItem(chip))}</ul></section>` : '';
  const box = a.canTick
    ? html`<div class="checklist vd-accept"><label><input type="checkbox" id="qc-accept" data-accept="1"${attr('checked', a.ticked ? true : null)}><span>${T.box} <span class="vd-hint">${plural(a.taste.length, T.boxHint, { v: a.versionNo })}</span></span></label></div>`
    : html`<p class="cg-body">${T.afterHard}</p>`;
  const taste = a.taste.length ? html`<section class="checkgroup"><p class="cg-h"><span class="cg-warn">${icon('alert')}</span>${plural(a.taste.length, T.tasteHead)}</p><ul class="warnlist">${a.taste.map(tasteItem(chip))}</ul>${staleNote(a)}${box}</section>` : staleNote(a);
  return html`${hard}${taste}`;
}

/** After approval: "Accepted by you on 9 Nov, 18:40: 2 checks (...)", or that a change made his tick stale. */
export function acceptedHtml(a) {
  if (a?.accepted) return html`<p class="cg-h"><span class="cg-good">${icon('check')}</span>${plural(a.accepted.n, T.accepted, { when: a.accepted.when, names: a.accepted.names })}</p>`;
  return a?.stale ? note(fmt(T.stale, { when: a.stale.when })) : '';
}
