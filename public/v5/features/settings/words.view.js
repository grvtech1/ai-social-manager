// "Words you corrected" in Settings, "Look and captions", as markup. Pure: { status: idle | loading | ready | failed, words, why, note, bad, busy } in, markup out.
import { html } from '../../core/html.js';
import { WORDS as W } from '../../strings/en.words.js';
import { fill } from './accounts.model.js';

const row = (readOnly, busy, words) => ({ id, heard, right, ask }) => html`<li><span class="per-text"><span lang="hi-Latn">${heard}</span> ${W.becomes} <b lang="hi-Latn">${right}</b>${words.filter((w) => w.heard === heard).length > 1 ? html`. ${W.listTwo}` : ask ? html`. ${W.listMaybe}` : ''}</span>${readOnly ? '' : html`<button type="button" class="btn sm" data-wordfix="${id}" aria-label="${fill(W.removeOf, { heard, right })}"${busy ? html` aria-disabled="true"` : ''}>${W.remove}</button>`}</li>`;

function body({ status, words = [], why = '', busy = false }, readOnly) {
  if (status === 'failed') return html`<p class="acc-msg" data-tone="error" role="alert">${fill(W.listFailed, { why })}</p><div class="acc-act"><button type="button" class="btn sm" data-wordfix-again>${W.retry}</button></div>`;
  if (status !== 'ready') return html`<p class="set-hint per-text">${W.listLoading}</p>`;
  return words.length ? html`<p class="set-hint per-text">${W.listWhy}</p><ul class="acc-rows checks">${words.map(row(readOnly, busy, words))}</ul>` : html`<p class="set-hint per-text">${W.listNone}</p>`;
}

export const wordsCard = (state = {}, { readOnly = false } = {}) => html`<section class="set-card acc-card" id="word-fixes" tabindex="-1" aria-labelledby="word-fixes-h"><div class="acc-head"><h3 id="word-fixes-h">${W.listTitle}</h3></div>${body(state, readOnly)}<p class="acc-msg" data-tone="${state.bad ? 'error' : 'ok'}" role="${state.bad ? 'alert' : 'status'}">${state.note ?? ''}</p></section>`;
