// "Change the slides" as markup: the slides lie on the desk as prints in one row, in the order of the post. A taped print stays where it is; the picked one
// has the four things he can do with it right under the row. Pure: the desk of arrange.prints.js in, markup out; no style attributes. The row is a list box:
// the arrow keys pick (arrange.wire.js), the buttons move, and one polite line says what happened or which rule of the app stands against it.
import { html } from '../../core/html.js';
import { icon } from '../../ui/icons.js';
import { fmt } from '../../strings/en.js';
import { MAKE } from '../../strings/en.pictures-make.js';

const A = MAKE.slides;

const nameOf = (s, total) => [s.words ? fmt(A.option, { n: s.n, total, text: s.words }) : fmt(A.label, { n: s.n, total }), s.joined ? A.joined : '', s.fixed ? A.fixed : ''].filter(Boolean).join(' ');

/** What lies on the paper: the slide's last picture, or its words until it has one. */
function faceView(s) {
  if (s.joined) return html`<span class="pic-pr-note">${A.joined}</span>`;
  return s.src ? html`<img src="${s.src}" alt="" draggable="false" decoding="async">` : html`<span class="pic-pr-note">${s.words}</span>`;
}

const printView = (s, desk) => html`<li class="pic-pr${s.fixed ? ' is-fixed' : ''}${s.joined ? ' is-joined' : ''}" id="${s.id}" role="option" aria-selected="${s.picked ? 'true' : 'false'}" tabindex="${s.picked ? '0' : '-1'}" data-pr="${s.n - 1}"${s.picked ? html` data-focus="pr"` : ''} aria-label="${nameOf(s, desk.total)}"><span class="pic-pr-print">${faceView(s)}${desk.drawing && !s.joined ? html`<span class="pic-pr-draw">${A.drawing}</span>` : ''}</span><span class="pic-pr-n">${s.n}</span></li>`;

/** The Sources page of a Classic news post: a picture of the post, not a slide of his. */
const sourcesView = (src) => html`<li class="pic-pr is-extra" id="pic-pr-sources" role="option" aria-selected="false" aria-disabled="true" aria-label="${A.sources}. ${A.sourcesHelp}"><span class="pic-pr-print"><img src="${src}" alt="" draggable="false" decoding="async"></span><span class="pic-pr-n">${A.sources}</span></li>`;

const toolView = (key, label, why, mark = '') => html`<button type="button" class="btn pic-tool" data-arr="${key}" data-focus="arr-${key}"${why ? html` aria-disabled="true"` : ''}>${label}${mark}</button>`;

function toolsView(p, total) {
  return html`<div class="pic-tools" role="group" aria-labelledby="pic-tools-h"><p class="pic-tools-h" id="pic-tools-h">${fmt(A.label, { n: p.n, total })}</p>
<div class="pic-tools-b">${toolView('earlier', html`${icon('back', { small: true })}${A.earlier}`, p.earlier)}${toolView('later', A.later, p.later, icon('arrow', { small: true }))}${toolView('copy', A.copy, p.copy)}${toolView('out', A.out, p.out)}</div></div>`;
}

/** The desk. `say` = { say, bad } of the flow; `conflict` = the two versions when another tab changed the post; `more` = what else he can change (below the row). */
export function arrangeView(desk, { say = { say: '', bad: false }, conflict = '', more = '' } = {}) {
  const prints = desk.slides.map((s) => printView(s, desk));
  const row = desk.sources ? [...prints.slice(0, -1), sourcesView(desk.sources), ...prints.slice(-1)] : prints;
  return html`<section class="pic-arr" id="pic-arr" aria-labelledby="pic-arr-h">${conflict}<div class="pic-src-head"><h2 id="pic-arr-h">${A.title}</h2><p><span class="pic-by-mouse">${A.leadMouse}</span><span class="pic-by-touch">${A.leadTouch}</span> ${A.leadTape}</p></div>
<ol class="pic-row-prints" id="pic-row-prints" role="listbox" aria-orientation="horizontal" aria-label="${A.row}">${row}</ol>
<div class="pic-slipline">${toolsView(desk.picked, desk.total)}<p class="pic-arr-say${say.bad ? ' is-no' : ''}" id="pic-arr-say" role="status" aria-live="polite">${say.say}</p></div>${more}</section>`;
}
