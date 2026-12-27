// "Facts you said" on Check: each date and number of the recording with his sentence, and beside it the sentence of the
// page, as a cutting from it. Pure. facts.panel.js draws the frame once, so the field keeps what he typed, and then only
// its rows and lines. css/check-post.css.
import { html } from '../../core/html.js';
import { FACTS as T } from '../../strings/en.facts.js';

/** The empty place. It stays hidden while there is no fact. */
export const factsPanel = () => html`<details class="box rv-fold rv-facts" data-facts hidden></details>`;

export const factsHead = () => html`<summary><b>${T.title}</b> <span data-facts-sum></span></summary>`;

export const factsFrame = () => html`${factsHead()}
  <p class="sf-help">${T.help}</p>
  <form class="sf-form" data-facts-form novalidate>
    <label for="rv-facts-url">${T.field}</label>
    <input id="rv-facts-url" type="url" inputmode="url" maxlength="2000" autocomplete="off" spellcheck="false">
    <button type="submit" class="btn" data-facts-go>${T.button}</button>
  </form>
  <p class="sf-say" role="status" tabindex="-1" data-facts-say></p>
  <div data-facts-offer></div>
  <p class="sf-read" data-facts-page></p>
  <ul class="sf-list" data-facts-rows></ul>`;

const linkOf = (p) => (p.url ? html`<a class="tlink" href="${p.url}" target="_blank" rel="noopener noreferrer">${p.title}</a>` : html`<b>${p.title}</b>`);

/** His words are often in Hindi letters while the video is marked as Hinglish: a screen reader needs the right one. */
const spokenIn = (text, lang) => {
  const own = /[\u0900-\u097F]/.test(text) ? 'hi' : lang;
  return own ? html` lang="${own}"` : '';
};

export function factsRows(m, lang = '') {
  return html`${m.rows.map((r) => html`<li class="sf-row" data-state="${r.state}">
    <div class="sf-you"><p class="sf-said"><b${spokenIn(r.said, lang)}>${r.said}</b>${r.word ? html` <span class="chip ${r.tone}">${r.word}</span>` : ''}</p><p class="sf-line"${spokenIn(r.sentence, lang)}>${r.sentence}</p></div>
    ${r.quote ? html`<figure class="sf-cut"><blockquote>${r.quote}</blockquote>${r.from ? html`<figcaption>${linkOf(r.from)}</figcaption>` : ''}</figure>` : ''}</li>`)}`;
}

export const factsPageLine = (m) => (m.page ? html`${T.readLast} ${linkOf(m.page)}` : html``);

export const factsOffer = (m) => (m.offer?.url ? html`<div class="sf-offer"><p>${T.offer} ${linkOf(m.offer)}</p><button type="button" class="btn sm" data-facts-offered="${m.offer.url}">${T.offerButton}</button></div>` : html``);
