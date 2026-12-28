// UI3: the row at the top of Edit about files of his that have no words (src/content/takes-heard.js says which and why): what is wrong,
// "Hear it again" and "Leave it out", or what the app does with them now. Pure: no DOM, no style attribute.
import { html } from '../../core/html.js';
import { icon } from '../../ui/icons.js';
import { fmt } from '../../strings/en.js';
import { NOWORDS as W } from '../../strings/en.edit.wait.js';

const LIST = new Intl.ListFormat('en', { style: 'long', type: 'conjunction' });
/** "It has no sound." inside brackets: "it has no sound". */
const inside = (why) => why.replace(/\.$/, '').replace(/^\p{Lu}/u, (c) => c.toLowerCase());

export const namesText = (files) => LIST.format(files.map((f) => f.name));
export const namesWithWhy = (files) => LIST.format(files.map((f) => fmt(W.why, { name: f.name, why: inside(f.why) })));

const takesLink = (id) => html`<a class="tlink" href="#/takes/${encodeURIComponent(id)}">${W.takes}</a>.`;

/** One line without a button: what was done, or that his own edit stays; `link`: it ends with the way to Your takes. */
export const noteRow = ({ text, id = '', link = false }) => html`<div class="band-row"><span>${text}${link ? takesLink(id) : ''}</span></div>`;

/** How long the running job still needs (src/content/hear-progress.js), or ''. */
export const leftOf = (p) => (p?.late ? W.late : p?.minutes ? fmt(W.left, { n: p.minutes }) : '');

/**
 * `info`: { files, without: [{ id, name, why }] } or null; `job`: the video's transcription when it is queued or running;
 * `busy`: a press is on its way; `error`: what a press answered; `goes`: what hearing it again sends, one sentence each.
 */
export function noWordsRow({ info, job = null, busy = false, error = '', goes = [] }) {
  const files = info?.without ?? [];
  if (!files.length) return html``;
  if (job) return html`<div class="band-row"><span>${fmt(job.status === 'running' ? W.running : info.paused ? W.paused : W.queued, { names: namesText(files), left: job.status === 'running' ? leftOf(job.progress) : '' })}</span></div>`; // paused: he paused all background work
  const alone = files.length === 1;
  const what = alone ? html`<b>${fmt(W.one, { n: info.files, name: files[0].name })}</b> ${files[0].why}` : html`<b>${fmt(W.many, { k: files.length, n: info.files, names: namesWithWhy(files) })}</b>`;
  const button = (name, label) => html`<button type="button" class="btn sm" data-nowords="${name}"${busy ? html` aria-disabled="true"` : ''}>${label}</button>`;
  return html`<div class="band-row warn">${icon('warn', { small: true })}<span>${what}${goes.length ? html` <span class="eb-goes">${goes.join(' ')}</span>` : ''}${error ? html` <span class="say bad" role="alert">${error}</span>` : ''}</span><span class="eb-acts">${button('again', alone ? W.again : W.againMany)}${button('out', alone ? W.out : W.outMany)}</span></div>`;
}
