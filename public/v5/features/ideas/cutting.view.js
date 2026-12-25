// App v5 Ideas: one story as a newspaper cutting, in three sizes (the big one, a smaller one, a thin line of the column). Pure.
import { html } from '../../core/html.js';
import { fmt } from '../../strings/en.js';
import { IDEAS as W } from '../../strings/en.ideas.js';
import { DROP_REASONS } from '../../../v2/features/ideas/ideas.model.js';
import { ageText, langAttr, reasonText, storyHref, videoHref } from './words.js';

/** "Acme Blog · 5 hours ago" set like a newspaper's masthead. */
export const mastheadOf = (s) => {
  const from = s.masthead || (s.kind === 'evergreen' && s.origin === 'idea_bank' ? W.ideaBank : s.origin === 'manual' ? W.ownTopic : W.noPublisher);
  return html`<p class="mast"><span class="mast-name">${from}</span>${s.publishers.length > 1 ? html` <span class="mast-more">+${s.publishers.length - 1}</span>` : ''}${s.ageHours === null ? '' : html` <span class="mast-age">${ageText(s.ageHours)}</span>`}</p>`;
};

export const stampOf = (s) => html`<span class="stamp s-${s.word}"><span class="sr">${fmt(W.wordLine, { word: '' })}</span>${W.word[s.word]}</span>`;

/** The app's reason, with the marker under its key words. */
export const whyLineView = (why) => {
  if (!why?.text) return '';
  const at = why.mark ? why.text.indexOf(why.mark) : -1;
  const body = at < 0 ? why.text : html`${why.text.slice(0, at)}<mark>${why.mark}</mark>${why.text.slice(at + why.mark.length)}`;
  return html`<p class="cut-why"><b>${W.whyYou}</b> ${body}</p>`;
};

export const warnText = (key, s) => (key === 'old' ? fmt(W.warn.old, { age: ageText(s.ageHours).replace(/ ago$/, ' old') }) : W.warn[key]);
export const warningsView = (s, max = 9) => (s.warnings.length ? html`<ul class="cut-warn">${s.warnings.slice(0, max).map((k) => html`<li>${warnText(k, s)}</li>`)}</ul>` : '');

export const reasonsView = (s) => (s.reasons.length ? html`<ul class="cut-reasons">${s.reasons.map((r) => html`<li class="${r.good ? 'good' : 'bad'}">${reasonText(r.key, r.good)}</li>`)}</ul>` : '');

/** The facts as short ticks, each with where it comes from and how sure it is; without single facts, who reported it. */
const factTicks = (s) => {
  if (s.ticks.length) {
    return html`<ul class="cut-facts">${s.ticks.map((f) => html`<li class="f-${f.state}"><span class="f-text">${f.text}</span> <span class="f-from">${f.sources.map((x) => x.publisher).filter(Boolean).join(', ')}, ${W.state[f.state].toLowerCase()}</span></li>`)}</ul>`;
  }
  return s.publishers.length ? html`<p class="cut-from">${fmt(W.reportedBy, { name: s.publishers.slice(0, 3).join(', ') })}</p>` : '';
};

const reasonsAsk = (s) => html`<div class="nfm" role="group" aria-label="${W.notForMeHead}"><p>${W.notForMeHead}</p>
${DROP_REASONS.map((r) => html`<button type="button" class="btn sm" data-act="drop" data-id="${s.id}" data-reason="${r.value}" data-focus="reason:${s.id}:${r.key}">${W.reasons[r.key]}</button>`)}
<button type="button" class="link" data-act="nfm-cancel" data-id="${s.id}" data-focus="cancel:${s.id}">${W.cancel}</button></div>`;

/** The buttons of a story. `ui` = { making: id, asking: id, errors: { id: text } }. `main` = the one main button of the screen. */
export function actionsView(s, ui = {}, { main = false, prefix = 'cut', noLater = false, makeWord = W.make, dropWord = W.notForMe } = {}) {
  const busy = ui.making === s.id;
  const make = s.videoId
    ? html`<p class="cut-made"><b>${W.made}</b></p><a class="btn${main ? ' y' : ' sm'}" href="${videoHref(s.videoId)}" data-focus="${prefix}-open:${s.id}">${W.openVideo}</a>`
    : html`<button type="button" class="btn${main ? ' y' : ' sm'}" data-act="make" data-id="${s.id}" data-focus="${prefix}-make:${s.id}"${busy ? html` aria-busy="true" disabled` : ''}>${busy ? W.making : makeWord}</button>`;
  const ask = ui.asking === s.id;
  return html`<div class="cut-acts">${make}
${noLater ? '' : html`<button type="button" class="btn sm quiet" data-act="later" data-id="${s.id}" data-focus="${prefix}-later:${s.id}">${W.later}</button>`}
<button type="button" class="btn sm quiet" data-act="nfm" data-id="${s.id}" data-focus="${prefix}-nfm:${s.id}" aria-expanded="${ask ? 'true' : 'false'}">${dropWord}</button></div>
${ask ? reasonsAsk(s) : ''}${ui.errors?.[s.id] ? html`<p class="cut-error" role="alert">${ui.errors[s.id]}</p>` : ''}`;
}

const headline = (s, level) => {
  const link = html`<a href="${storyHref(s.id)}" data-focus="title:${s.id}"${langAttr(s) ? html` lang="${s.lang}"` : ''}>${s.title}</a>`;
  return level === 2 ? html`<h2 class="cut-h" id="h-${s.id}">${link}</h2>` : html`<h3 class="cut-h" id="h-${s.id}">${link}</h3>`;
};

const open = (s, size, at) => html`class="cut cut-${size} c${at % 4}" data-story="${s.id}" aria-labelledby="h-${s.id}" tabindex="-1"`;

export function cuttingView(s, ui = {}, size = 'mid', at = 0) {
  if (size === 'thin') {
    return html`<li ${open(s, size, at)}><div class="thin-text">${headline(s, 3)}
<p class="thin-meta">${stampOf(s)} <span>${s.masthead}</span> ${s.ageHours === null ? '' : html`<span>${ageText(s.ageHours)}</span>`} ${s.reasons[0] ? html`<span class="thin-why">${reasonText(s.reasons[0].key, s.reasons[0].good)}</span>` : ''}</p></div>
${actionsView(s, ui)}</li>`;
  }
  const lead = size === 'lead';
  return html`<article ${open(s, size, at)}>
<div class="cut-top">${mastheadOf(s)}${stampOf(s)}</div>
${headline(s, lead ? 2 : 3)}
${s.what.map((line) => html`<p class="cut-what">${line}</p>`)}
${whyLineView(s.why)}
${warningsView(s, lead ? 9 : 2)}
${actionsView(s, ui, { main: lead })}
${lead ? html`${factTicks(s)}${reasonsView(s)}` : reasonsView(s)}
</article>`;
}
