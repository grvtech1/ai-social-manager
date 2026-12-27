// "Facts you said" on Check: each date and number of the recording with his sentence, and beside it the sentence of the
// page, as a cutting from it. Pure. facts.panel.js draws the frame once, so the field keeps what he typed, and then only
// its rows and lines. css/check-post.css.
import { html } from '../../core/html.js';
import { FACTS as T } from '../../strings/en.facts.js';

/** The empty place. It stays hidden while there is no fact. */
export const factsPanel = () => html`<section class="box rv-facts" data-facts aria-label="${T.title}" hidden></section>`;

export const factsFrame = () => html`<h3 class="sh">${T.title}</h3>
  <p class="sf-help">${T.help}</p>
  <form class="sf-form" data-facts-form novalidate>
    <label for="rv-facts-url">${T.field}</label>
    <input id="rv-facts-url" type="url" inputmode="url" maxlength="500" autocomplete="off" spellcheck="false">
    <button type="submit" class="btn" data-facts-go>${T.button}</button>
  </form>
  <div data-facts-offer></div>
  <p class="sf-say" role="status" tabindex="-1" data-facts-say></p>
  <p class="sf-read" data-facts-page></p>
  <ul class="sf-list" data-facts-rows></ul>`;

const linkOf = (p) => (p.url ? html`<a class="tlink" href="${p.url}" target="_blank" rel="noopener noreferrer">${p.title}</a>` : html`<b>${p.title}</b>`);

export function factsRows(m, lang = '') {
  const spoken = lang ? html` lang="${lang}"` : '';
  return html`${m.rows.map((r) => html`<li class="sf-row" data-state="${r.state}">
    <div class="sf-you"><p class="sf-said"><b${spoken}>${r.said}</b>${r.word ? html` <span class="chip ${r.tone}">${r.word}</span>` : ''}</p><p class="sf-line"${spoken}>${r.sentence}</p></div>
    ${r.quote ? html`<figure class="sf-cut"><blockquote>${r.quote}</blockquote><figcaption>${linkOf(r.page)}</figcaption></figure>` : ''}</li>`)}`;
}

export const factsPageLine = (m) => (m.page ? html`${T.readLast} ${linkOf(m.page)}` : html``);

export const factsOffer = (m) => (m.offer?.url ? html`<div class="sf-offer"><p>${T.offer} ${linkOf(m.offer)}</p><button type="button" class="btn sm" data-facts-offered="${m.offer.url}">${T.offerButton}</button></div>` : html``);
