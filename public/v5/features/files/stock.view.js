// UI3 "Your files": finding a free clip, the inside of its <dialog>. Pure HTML. The licence and the credit stand under
// each clip before he takes it, and go with it into his files.
import { html } from '../../core/html.js';
import { icon } from '../../ui/icons.js';
import { fmt } from '../../strings/en.js';
import { STOCK as S } from '../../strings/en.files-more.js';

export const KEY_PLACE = '#/settings/accounts?field=pexels_api_key';

export const STOCK_DIALOG = html`<dialog class="fl-dlg fl-stockdlg" id="fl-stockdlg" aria-labelledby="fl-stock-h"><div id="fl-stockhead"></div>
<form class="fl-stockform" role="search" novalidate><label for="fl-stockq">${S.ask}</label><input id="fl-stockq" type="search" maxlength="100" autocomplete="off"><button type="submit" class="btn y">${S.search}</button></form>
<div id="fl-stockbody"></div><p class="fl-source"><a class="link" href="https://www.pexels.com" target="_blank" rel="noopener noreferrer">${S.source}</a></p><p class="sr" id="fl-stocksay" role="status"></p></dialog>`;

export const stockHeadView = (title) => html`<div class="fl-dhead"><h2 id="fl-stock-h">${title ? fmt(S.titleFor, { title }) : S.title}</h2><button type="button" class="btn sm" data-stock="close" data-focus="stock:close">${icon('close', { small: true })}${S.close}</button></div>`;

/** Only a secure address from the answer becomes a link or a picture. */
const secure = (url) => (/^(https:|data:image\/)/.test(String(url ?? '')) ? url : '');
export const creditOf = (author) => fmt('Video by {author} on Pexels', { author: author || S.author });

function cardView(clip, { busy, done, notes }) {
  const author = clip.author || S.author;
  const state = done.has(clip.id)
    ? html`<p class="fl-got" data-focus="put:${clip.id}" tabindex="-1">${icon('check', { small: true })}${S.done}</p>`
    : html`<button type="button" class="btn" data-put="${clip.id}" data-focus="put:${clip.id}" aria-label="${fmt(S.putHeard, { author })}"${busy ? html` aria-disabled="true"` : ''}${busy === clip.id ? html` aria-busy="true"` : ''}>${busy === clip.id ? S.putting : S.put}</button>`;
  const page = secure(clip.pageUrl);
  return html`<li class="fl-clip">${secure(clip.image) ? html`<img src="${clip.image}" alt="${fmt(S.alt, { author })}" loading="lazy" decoding="async">` : ''}
<p class="fl-clip-facts">${clip.duration ? fmt(S.seconds, { n: Math.round(clip.duration) }) : ''}${clip.quality ? ` · ${clip.quality}` : ''}</p>
<p class="fl-clip-credit">${fmt(S.credit, { credit: creditOf(clip.author) })}</p>
${page ? html`<a class="link" href="${page}" target="_blank" rel="noopener noreferrer">${S.see}</a>` : ''}
${notes.get(clip.id) ? html`<p class="fl-problem" role="alert">${notes.get(clip.id)}</p>` : ''}${state}</li>`;
}

/**
 * state = { phase: 'ask' | 'searching' | 'found' | 'noKey' | 'failed', clips, why, busy: id, done: Set, notes: Map(id -> problem) }.
 */
export function stockBodyView(state) {
  if (state.phase === 'searching') return html`<p class="fl-working">${S.searching}</p><span class="fl-busy" aria-hidden="true"></span>`;
  if (state.phase === 'noKey') return html`<div class="fl-stock-note"><p>${S.noKey}</p><a class="btn" href="${KEY_PLACE}">${S.keyLink}</a></div>`;
  if (state.phase === 'failed') return html`<p class="fl-problem fl-stock-note" role="alert">${fmt(S.failed, { why: state.why })}</p>`;
  if (state.phase !== 'found') return '';
  if (!state.clips.length) return html`<p class="fl-stock-note">${S.none}</p>`;
  return html`<p class="fl-stock-licence">${S.licence}</p><ul class="fl-clips">${state.clips.map((clip) => cardView(clip, state))}</ul>`;
}
