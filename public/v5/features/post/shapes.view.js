// The folded part "A square or wide copy" on Post. Pure: model in, markup out. The part itself stands in page.view.js; this fills it.
import { html } from '../../core/html.js';
import { fmt } from '../../strings/en.js';
import { CHECK_POST } from '../../strings/en.check-post.js';

const T = CHECK_POST.shapes;

const links = (r) => html`<span class="shape-files">${T.download}: ${r.files.map((f) => html`<a class="tlink" href="${f.url}" download="${f.name}" aria-label="${T.file[f.key]}: ${T.names[r.shape]}">${T.file[f.key]}</a>`)}</span>`;

function sideOf(r, { canMake, laptop, asking }) {
  if (r.state === 'ready') return links(r);
  if (r.state === 'waiting' || r.state === 'working') return html`<span class="shape-say">${T[r.state]}</span>`;
  const button = laptop && canMake ? html`<button type="button" class="btn sm" data-shape="${r.shape}"${r.state === 'failed' ? html` aria-label="${T.again}: ${T.make[r.shape]}"` : ''}${asking ? html` disabled` : ''}>${r.state === 'failed' ? T.again : T.make[r.shape]}</button>` : '';
  return html`${r.state === 'failed' ? html`<span class="shape-say bad">${T.failed}</span>` : ''}${button}`;
}

/** laptop = false on the phone: it downloads what is ready, and a copy is made on the laptop. asking = a press is on its way. */
export const shapesView = (m, { laptop = true, asking = false } = {}) => html`<p class="d">${T.say}</p>${laptop ? '' : html`<p class="d">${T.laptop}</p>`}${m.canMake ? '' : html`<p class="d">${T.noVideo}</p>`}
  <ul class="shape-list">${m.rows.map((r) => html`<li class="shape"><span><b>${T.names[r.shape]}</b> ${T.hints[r.shape]}</span>${sideOf(r, { canMake: m.canMake, laptop, asking })}</li>`)}</ul>`;

export const partHead = () => html`<summary><b>${T.title}</b> <span>${T.use}</span></summary>`;

/** What to say when a copy that was being made is there, or could not be made, at the next look: { text, bad }. */
export function newsOf(before, after) {
  const was = (shape) => before?.rows.find((r) => r.shape === shape)?.state;
  const news = after.rows.filter((r) => ['waiting', 'working'].includes(was(r.shape)) && ['ready', 'failed'].includes(r.state));
  return { text: news.map((r) => fmt(r.state === 'ready' ? T.ready : T.notMade, { name: T.names[r.shape] })).join(' '), bad: news.some((r) => r.state === 'failed') };
}
