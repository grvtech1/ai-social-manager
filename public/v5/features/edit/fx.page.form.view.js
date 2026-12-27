// "The page at your words": the link and the words he gives, a page the video has already, and one button. Also what an
// effect that has its own page says about it. Pure: fx.page.form.js holds the state and makes the calls.
import { html } from '../../core/html.js';
import { FX, fill } from '../../strings/en.effects.js';

const W = FX.web;

/** A captured page is kept as "<site> (<date>).png". */
export const pageName = (asset) => String(asset?.original_name ?? '').replace(/\.png$/i, '') || W.aPage;

/** The pages he need not type: the ones taken before, then the script's sources. */
function offersView({ sources = [], taken = [] } = {}, pick) {
  if (!sources.length && !taken.length) return '';
  const option = (value, text) => html`<option value="${value}"${value === pick ? html` selected` : ''}>${text}</option>`;
  return html`<label class="lb" for="fxc-webpick">${W.have}</label><select id="fxc-webpick" data-fx-page="pick">${option('', W.haveNone)}
${taken.length ? html`<optgroup label="${W.taken}">${taken.map((a) => option(`pic:${a.id}`, pageName(a)))}</optgroup>` : ''}
${sources.length ? html`<optgroup label="${W.sources}">${sources.map((s) => option(`src:${s.id}`, [s.publisher, s.title].filter(Boolean).join(': ') || s.url))}</optgroup>` : ''}</select>`;
}

/** `marks`: a line or a circle, so the words are the ones to mark. `said`: what went wrong with the last press. */
export function pageFormView({ url = '', words = '', pick = '', busy = false, said = '', offers = undefined, marks = false }) {
  return html`<div class="fxp-web">
<label class="lb" for="fxc-weblink">${W.link}</label><input type="text" inputmode="url" id="fxc-weblink" data-fx-page="url" value="${url}" maxlength="500" autocomplete="off" spellcheck="false">
${offersView(offers, pick)}
<label class="lb" for="fxc-webwords">${marks ? W.wordsMark : W.words}</label><input type="text" id="fxc-webwords" data-fx-page="words" value="${words}" maxlength="200" autocomplete="off">
<button type="button" class="btn k" data-fx-do="getpage"${busy ? html` aria-disabled="true" aria-busy="true"` : ''}>${busy ? W.getting : W.get}</button>
${busy ? html`<p class="fxp-help">${W.wait}</p>` : ''}${said ? html`<p class="fxp-note">${said}</p>` : ''}</div>`;
}

/**
 * In the settings of an effect. `own`: its page ({ text }) or null; `name`: that page's name; `open`: the form is unfolded;
 * `need`: the video leaves the effect out for want of a page, so the form is not folded away at all.
 */
export function ownPageView({ own, name = '', open = false, need = false, form }) {
  const has = own ? html`<p class="fxp-help">${fill(W.onPage, { name, words: own.text })}</p><button type="button" class="link fxp-takeoff" data-fx-reset="from">${W.takeOff}</button>` : '';
  if (need && !own) return html`<div class="fxp-own">${form}</div>`;
  return html`<div class="fxp-own">${has}<details class="fxp-another"${open ? html` open` : ''}><summary>${W.another}</summary>${form}</details></div>`;
}
