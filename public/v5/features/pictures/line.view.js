// Another line for the cover, as markup: the cover the post has now, once for each of the AI's other lines, with the line on a strip of paper over it. One press
// puts it on the cover. Pure: the lines, the cover's picture and the state in, markup out; no style attributes, every word escaped.
import { html } from '../../core/html.js';
import { MAKE } from '../../strings/en.pictures-make.js';
import { langOf } from '../../../v2/features/posts/posts.api.js';
import { partsOf } from './line.flow.js';

const L = MAKE.line;

const wordsView = (line) => partsOf(line).map((p) => (p.star ? html`<span class="pic-ln-star">${p.text}</span>` : p.text));

function lineView(line, i, { src, off, busy }) {
  const lang = langOf(line);
  return html`<li class="pic-ln"><span class="pic-ln-print">${src ? html`<img src="${src}" alt="" decoding="async">` : ''}<span class="pic-ln-strip" id="pic-ln-${i}"${lang ? html` lang="${lang}"` : ''}>${wordsView(line)}</span></span><button type="button" class="btn" data-line="${i}" data-focus="line-${i}" aria-describedby="pic-ln-${i}"${busy ? html` aria-busy="true"` : ''}${off ? html` disabled` : ''}>${busy ? L.using : L.use}</button></li>`;
}

/** Nothing at all when the AI wrote no other line. `drawing` = the app draws the slides now and takes no new line. */
export function linesView({ lines, src = null, drawing = false, st = { busy: '', say: '', bad: false } }) {
  if (!lines.length) return '';
  const off = drawing || Boolean(st.busy);
  const say = st.say || (drawing && !st.busy ? L.wait : '');
  return html`<section class="pic-lines" aria-labelledby="pic-lines-h"><div class="pic-src-head"><h2 id="pic-lines-h">${L.title}</h2><p>${L.lead}</p></div>
<ul class="pic-lns">${lines.map((line, i) => lineView(line, i, { src, off, busy: st.busy === line }))}</ul><p class="pic-ln-say${st.bad ? ' is-no' : ''}" role="status" aria-live="polite">${say}</p></section>`;
}
