// App v5 Ideas: one story as a newspaper cutting, in three sizes (the big one, a smaller one, a thin line of the column). Pure.
import { html } from '../../core/html.js';
import { fmt } from '../../strings/en.js';
import { IDEAS as W } from '../../strings/en.ideas.js';
import { DROP_REASONS } from '../../../v2/features/ideas/ideas.model.js';
import { ageText, langAttr, reasonText, storyHref, videoHref } from './words.js';

/** "Acme Blog · 5 hours ago" set like a newspaper's masthead. */
export const mastheadOf = (s) => {
  const from = s.masthead || (s.kind === 'evergreen' && s.origin === 'idea_bank' ? W.ideaBank : s.origin === 'manual' ? W.ownTopic : W.noPublisher);
  return html`<p class="mast"><span class="mast-name">${from}</span>${s.publishers.length > 1 ? html` <span class="mast-more">${fmt(W.morePublishers, { n: s.publishers.length - 1 })}</span>` : ''}${s.ageHours === null ? '' : html` <span class="mast-age">${ageText(s.ageHours)}</span>`}</p>`;
};

export const stampOf = (s) => html`<span class="stamp s-${s.word}"><span class="sr">${fmt(W.wordLine, { word: '' })}</span>${W.word[s.word]}</span>`;

const lower = (t) => (/^[A-Z][a-z' ]/.test(t) ? `${t[0].toLowerCase()}${t.slice(1)}` : t); // "Fits your channel" runs on after the colon, "AI" stays
/** Parts that are no reason: the age (the masthead says it), a bare score, or only that this is news. */
const NOISE = /^(news|score [\d.]+|just published|\d+(h| hours| days) old)$/i;
/** The app's own words for this story; "" when nothing but noise is left. */
const ownWhy = (why) => (why?.text ?? '').split(' · ').map((part) => part.trim()).filter((part) => part && !NOISE.test(part)).join(' · ');

/** One line of reasons, with the marker under its key words: the app's own reason, else the two that decided the strength word. */
export const whyLineView = (s) => {
  const own = ownWhy(s.why);
  const say = (list) => list.map((r) => lower(reasonText(r.key, r.good)));
  const good = say(s.reasons.filter((r) => r.good));
  const bad = say(s.reasons.filter((r) => !r.good));
  const words = own ? [own] : good.length ? good : bad;
  if (!words.length) return '';
  const head = own || good.length ? W.goodBecause : W.weakBecause;
  const mark = own && own.startsWith(s.why.mark) ? s.why.mark : words[0];
  const [first, ...rest] = words;
  const lead = first.startsWith(mark) ? html`<mark>${mark}</mark>${first.slice(mark.length)}` : first;
  return html`<p class="cut-why"><b>${head}</b> ${lead}${rest.length ? `, ${rest.join(', ')}` : ''}${head === W.goodBecause && bad.length ? html` <span class="why-but">${W.but} ${bad.join(', ')}</span>` : ''}</p>`;
};

export const warnText = (key, s) => (key === 'old' ? fmt(W.warn.old, { age: ageText(s.ageHours).replace(/ ago$/, ' old') }) : W.warn[key]);
export const warningsView = (s, max = 9) => (s.warnings.length ? html`<ul class="cut-warn">${s.warnings.slice(0, max).map((k) => html`<li>${warnText(k, s)}</li>`)}</ul>` : '');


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
export function actionsView(s, ui = {}, { main = false, prefix = 'cut', noLater = false, makeWord = W.make, dropWord = W.notForMe, quiet = false } = {}) {
  const busy = ui.making === s.id;
  const make = s.videoId
    ? html`<p class="cut-made"><b>${W.made}</b></p><a class="btn${main ? ' y' : ' sm'}" href="${videoHref(s.videoId)}" data-focus="${prefix}-open:${s.id}">${W.openVideo}</a>`
    : html`<button type="button" class="btn${main ? ' y' : ' sm'}${quiet ? ' quiet' : ''}" data-act="make" data-id="${s.id}" data-focus="${prefix}-make:${s.id}"${busy ? html` aria-busy="true" aria-disabled="true"` : ''}>${busy ? W.making : makeWord}</button>`;
  const ask = ui.asking === s.id;
  if (s.videoId) return html`<div class="cut-acts">${make}</div>`; // it is a video now: nothing to keep or remove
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
${actionsView(s, ui, { quiet: true })}</li>`;
  }
  const lead = size === 'lead';
  return html`<article ${open(s, size, at)}>
<div class="cut-top">${mastheadOf(s)}${stampOf(s)}</div>
${headline(s, lead ? 2 : 3)}
${s.what.map((line) => html`<p class="cut-what">${line}</p>`)}
${whyLineView(s)}
${warningsView(s, lead ? 9 : 2)}
${actionsView(s, ui, { main: lead })}
${lead ? factTicks(s) : ''}
</article>`;
}
