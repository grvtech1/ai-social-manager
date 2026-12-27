// "What it claims": a folded box on Check with every claim, the sentence of its page and the link. Pure. Nothing to tick: css/check-post.css.
import { html } from '../../core/html.js';
import { fmt } from '../../strings/en.js';
import { CHECK_POST } from '../../strings/en.check-post.js';

const T = CHECK_POST.claims;

/** The folded box; claims.panel.js fills it when he opens it. '' for a video that claims nothing. */
export const claimsPanel = (count) => (count ? html`<details class="box rv-fold rv-claims" data-claims><summary><b>${T.title}</b> <span>${fmt(count === 1 ? T.count.one : T.count.many, { n: count })}</span></summary>
  <p class="line" data-claims-say role="status" tabindex="-1"></p><div data-claims-body></div></details>` : '');

const pageView = (p) => html`<p class="cl-page">${p.url ? html`<a class="tlink" href="${p.url}" target="_blank" rel="noopener noreferrer">${p.title}</a>` : html`<b>${p.title}</b>`} <span>${p.meta}</span></p>`;
const proofView = (p) => html`<p class="cl-note">${p.lead}</p>${p.quote ? html`<blockquote class="cl-quote">${p.quote}</blockquote>` : ''}${p.page ? pageView(p.page) : ''}`;

const rowView = (r, lang) => html`<li class="cl-row" data-claim="${r.id}">
  <p class="cl-text"${lang ? html` lang="${lang}"` : ''}>${r.text}</p>
  <p class="cl-word"><span class="${r.tone ? `chip ${r.tone}` : 'cl-quiet'}">${r.word}</span> <span>${r.kind}</span></p>
  ${r.notes.map((note) => html`<p class="cl-note">${note}</p>`)}${r.proofs.map(proofView)}${r.pages.map(pageView)}</li>`;

export const claimsView = (m, { lang = '' } = {}) => html`<ul class="cl-list">${m.rows.map((r) => rowView(r, lang))}</ul>${m.quotes.map((line) => html`<p class="cl-note">${line}</p>`)}`;

/** A press that reads again: after a failed load (retry), or when the script has changed since the page was opened (reload). */
export const claimsAgain = (act) => html`<p class="rv-acts"><button type="button" class="btn sm" data-claims-act="${act}">${T[act]}</button></p>`;
