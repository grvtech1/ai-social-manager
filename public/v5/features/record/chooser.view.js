// UI3 step 6 (parity row 62): the chooser on Home. Pure.
import { html } from '../../core/html.js';
import { fmt } from '../../strings/en.js';
import { ENTRY } from '../../strings/en.record.js';
import { filmedLine } from '../recording/ways-in.js';

const H = ENTRY.home;

/** `choices` = recordChoices(videos). Each row opens the Record screen for that script. */
export function chooserView({ rows, total }) {
  if (!rows.length) return html`<section class="box rec-choose" aria-labelledby="rc-h"><h3 id="rc-h">${H.title}</h3><p class="rec-hint">${H.none}</p><a class="btn sm" href="#/videos">${ENTRY.videos}</a>${filmedLine}</section>`;
  return html`<section class="box rec-choose" aria-labelledby="rc-h"><h3 id="rc-h">${H.title}</h3><p class="rec-hint">${H.lead}</p>
<ul class="rec-choices">${rows.map((r) => html`<li><span class="rec-ctitle"${r.lang ? html` lang="${r.lang === 'hinglish' ? 'hi-Latn' : r.lang}"` : ''}>${r.title || ENTRY.untitled}</span><a class="btn sm" href="${r.href}">${ENTRY.record}</a></li>`)}</ul>
${total > rows.length ? html`<p class="rec-hint">${fmt(H.more, { n: rows.length, total })}</p>` : ''}${filmedLine}</section>`;
}
