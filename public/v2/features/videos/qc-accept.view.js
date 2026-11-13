// QC single tick (9 Nov 2026): the failing checks in the Checks tab, his one tick, and the screens he looks at himself.
// Markup only, escaped, from the model of qc-accept.model.js. A hard check says what was found, how to fix it and why no
// tick is offered; the screens (privacy.media) show where each plays (seek chips), a picture for a still and what the scan
// found, each with its own box; the taste checks say what was measured and where, then ONE box covers them all.
import { html } from '../../core/dom.js';
import { STRINGS } from '../../strings/en.js';
import { icon, attr, fmt, plural } from '../../ui/button.js';

const T = STRINGS.videos.accept;
const P = STRINGS.videos.privacy;
const at = (x, chip) => (x.chips.length ? html`<span class="warn-at">${x.chips.map(chip)}</span>` : '');
const hardItem = (chip) => (x) => html`<li>${at(x, chip)}<span><strong>${x.label}</strong> ${x.detail}${x.fix ? html`<br>${fmt(T.how, { fix: x.fix })}` : ''}<br><span class="vd-hint">${fmt(T.noTick, { why: x.why })}</span></span></li>`;
const tasteItem = (chip) => (x) => html`<li>${at(x, chip)}<span><strong>${x.label}</strong> ${x.detail}${x.fix ? html` <span class="vd-hint">${fmt(T.suggest, { fix: x.fix })}</span>` : ''}</span></li>`;
const note = (text) => html`<p class="cg-h"><span class="cg-warn">${icon('alert')}</span>${text}</p>`;
const good = (text) => html`<p class="cg-h"><span class="cg-good">${icon('check')}</span>${text}</p>`;

function staleNote(a) {
  if (a.staleTick) return note(T.staleTick);
  return a.stale ? note(fmt(T.stale, { when: a.stale.when })) : '';
}

// One flagged screen: where it plays, a picture when it is a still, what the scan found.
const screenItem = (chip) => (g) => html`<li>${at(g, chip)}<span>${g.url ? html`<img class="vd-shot" src="${g.url}" alt="${fmt(P.picture, { name: g.name })}" loading="lazy">` : ''}<strong>${g.name}</strong> <span class="vd-hint">${g.kind}. ${g.chips.length ? '' : `${P.none} `}${g.scan}</span></span></li>`;
const screenBox = (g) => html`<label><input type="checkbox" id="qc-privacy-${g.index}" data-privacy="${g.key}"${attr('checked', g.checked ? true : null)}><span>${fmt(P.box, { name: g.name })}</span></label>`;

/** The screens nobody has checked: the evidence and one box per screen (his own look, not the tick). */
function screensHtml(a, chip) {
  const p = a.privacy;
  if (!p) return '';
  return html`<section class="checkgroup"><p class="cg-h"><span class="cg-you">${icon('hand')}</span>${plural(p.groups.length, P.head)}</p><p class="cg-body">${P.look}</p><ul class="warnlist">${p.groups.map(screenItem(chip))}</ul>${p.stale || a.screenStale ? note(P.stale) : ''}<div class="checklist vd-accept">${p.groups.map(screenBox)}</div></section>`;
}

// A page the video quotes that changed: its link, what the check found, and his "Page still says this" (data-action confirm-source).
const sourceItem = (s) => html`<li><span><strong>${s.url ? html`<a href="${s.url}" target="_blank" rel="noopener noreferrer">${s.title}</a>` : s.title}</strong>${s.note ? html`<br><span class="vd-hint">${fmt(T.sourceNote, { note: s.note })}</span>` : ''}<br><button class="btn btn-sm" type="button" data-action="confirm-source" data-source="${s.id}">${T.sourceBtn}</button></span></li>`;
const sourcesHtml = (a) => (a.sources?.length ? html`<section class="checkgroup"><p class="cg-h"><span class="cg-you">${icon('hand')}</span>${plural(a.sources.length, T.sourcesHead)}</p><p class="cg-body">${T.sourcesBody}</p><ul class="warnlist">${a.sources.map(sourceItem)}</ul></section>` : '');

/** The failing checks before approval: hard ones first, then the screens, then the taste ones and the one box (or why there is no box yet). */
export function acceptHtml(a, { chip }) {
  if (!a || (!a.hard.length && !a.taste.length && !a.privacy && !a.sources?.length)) return a ? staleNote(a) : '';
  const hard = a.hard.length ? html`<section class="checkgroup"><p class="cg-h"><span class="cg-bad">${icon('x')}</span>${plural(a.hard.length, T.hardHead)}</p><ul class="warnlist">${a.hard.map(hardItem(chip))}</ul></section>` : '';
  const box = a.canTick
    ? html`<div class="checklist vd-accept"><label><input type="checkbox" id="qc-accept" data-accept="1"${attr('checked', a.ticked ? true : null)}><span>${T.box} <span class="vd-hint">${plural(a.taste.length, T.boxHint, { v: a.versionNo })}</span></span></label></div>`
    : html`<p class="cg-body">${T.afterHard}</p>`;
  const taste = a.taste.length ? html`<section class="checkgroup"><p class="cg-h"><span class="cg-warn">${icon('alert')}</span>${plural(a.taste.length, T.tasteHead)}</p><ul class="warnlist">${a.taste.map(tasteItem(chip))}</ul>${staleNote(a)}${box}</section>` : staleNote(a);
  return html`${sourcesHtml(a)}${hard}${screensHtml(a, chip)}${taste}`;
}

/** After approval: "Accepted by you on 9 Nov, 18:40: 2 checks (...)", "Screen checked by you on ...", or that a change made them stale. */
export function acceptedHtml(a) {
  const tick = a?.accepted ? good(plural(a.accepted.n, T.accepted, { when: a.accepted.when, names: a.accepted.names })) : a?.stale ? note(fmt(T.stale, { when: a.stale.when })) : '';
  const screens = a?.screenChecked ? good(fmt(P.checked, { when: a.screenChecked.when })) : a?.screenStale ? note(P.stale) : '';
  return html`${tick}${screens}`;
}
