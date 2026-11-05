// R4-V2 P3-B1: list rows. listRow = thumb + 2-line title + meta + at most one button. videoRow = a link row for the Videos list
// and Today: selected is aria-current="true" (CSS draws the 3 px accent bar). A Hinglish title carries lang="hi-Latn".
import { html } from '../core/dom.js';
import { button, attr, safeLang } from './button.js';
import { poster } from './poster.js';
import { tag } from './tag.js';

/** listRow({ thumbHtml?, title, lang?, metaHtml?, button?: button props }); thumbHtml / metaHtml are markup only as raw() values. */
export function listRow({ thumbHtml, title, lang, metaHtml, button: btn } = {}) {
  return html`<div class="lrow">${thumbHtml ?? ''}<div class="lrow-body"><p class="row-t"${attr('lang', safeLang(lang))}>${title}</p>${metaHtml ? html`<p class="row-s">${metaHtml}</p>` : ''}</div>${btn ? button({ size: 'sm', ...btn }) : ''}</div>`;
}

/** videoRow({ video: { id, title, short?, style?, stage, lang? }, selected? }) */
export function videoRow({ video, selected = false } = {}) {
  const v = video ?? {};
  if (v.id == null) throw new TypeError('videoRow: video.id is required');
  return html`<a class="vrow" href="#/videos/${encodeURIComponent(v.id)}"${attr('aria-current', selected ? 'true' : null)}>${poster({ video: v, size: 'sm' })}<span class="vrow-body"><span class="row-t"${attr('lang', safeLang(v.lang))}>${v.title}</span><span class="row-s">${v.stage ? tag({ stage: v.stage }) : ''}</span></span></a>`;
}
