// UI3 "Your files": the form for one chosen file (the inside of a <dialog>): what it is, whose it is, and licence and
// credit where it is not his own. Every field is in the page from the start and shown or hidden, so typed words stay.
import { html } from '../../core/html.js';
import { linked } from '../../ui/text-links.js';
import { fmt } from '../../strings/en.js';
import { FILES as F } from '../../strings/en.files.js';
import { REPLACE } from '../../strings/en.files-more.js';
import { kindsOf, previewKind, sizeText } from './add.model.js';

const A = F.adding;

const radio = (name, value, label, checked) => html`<label class="fl-pick"><input type="radio" name="${name}" value="${value}"${checked ? html` checked` : ''}><span>${label}</span></label>`;
const check = (name, label, checked) => html`<label class="fl-pick"><input type="checkbox" name="${name}"${checked ? html` checked` : ''}><span>${label}</span></label>`;
const field = (name, label, max) => html`<label class="fl-field" data-field="${name}" hidden><span>${label}</span><input type="text" name="${name}" maxlength="${max}" autocomplete="off" aria-describedby="fl-e-${name}"></label>`;
const problem = (name) => html`<p class="fl-problem" id="fl-e-${name}" data-problem="${name}" hidden></p>`;

function preview(file, src) {
  const shows = previewKind(file.name);
  if (shows === 'image') return html`<img src="${src}" alt="${file.name}">`;
  if (shows === 'video') return html`<video src="${src}" controls preload="metadata" playsinline aria-label="${file.name}"></video>`;
  return html`<audio src="${src}" controls preload="metadata" aria-label="${file.name}"></audio>`;
}

/**
 * `item` = { file, pasted }, `src` = a blob: address of it, `at` = { i, n } in the files he chose together, and for a file
 * that replaces a missing one { want: its kind, video: the title of the video it is added for }.
 */
export function addFormView({ file, pasted = false }, src, { i = 1, n = 1, want = '', video = '' } = {}) {
  const kinds = kindsOf(file.name);
  const chosen = kinds.includes(want) ? want : kinds.length === 1 ? kinds[0] : pasted ? 'screenshot' : '';
  return html`<form class="fl-form" novalidate>
<div class="fl-dhead"><h2 id="fl-ah">${A.title}</h2>${n > 1 ? html`<span class="fl-queue">${fmt(A.queue, { i, n })}</span>` : ''}</div>
<p class="fl-stays">${A.stays}${video ? html` <b>${fmt(REPLACE.forVideo, { video })}</b>` : ''}</p>
<div class="fl-dmain"><div class="fl-preview">${preview(file, src)}<p class="fl-help">${fmt(A.size, { name: file.name, size: sizeText(file.size) })}</p></div>
<div>
<fieldset data-group="kind"><legend>${A.kind}</legend>${kinds.map((kind) => radio('kind', kind, A.kinds[kind], kind === chosen))}${problem('kind')}</fieldset>
<fieldset data-group="rights"><legend>${A.whose}</legend>${radio('rights', 'owned', A.whoseOwn)}${radio('rights', 'cc', A.whoseFree)}${radio('rights', 'licensed', A.whoseMay)}${problem('rights')}
${field('license', A.license, 200)}${problem('license')}${field('credit', A.credit, 200)}${problem('credit')}</fieldset>
<fieldset data-group="ai_video" hidden><legend class="sr">${A.kinds.ai_video}</legend>${field('generator', A.generator, 60)}${problem('generator')}${check('rules', A.rules, false)}${problem('rules')}</fieldset>
<fieldset data-group="music" hidden><legend>${A.where}</legend>${check('youtube', A.youtube, true)}${check('instagram', A.instagram, true)}${problem('where')}</fieldset>
<p class="fl-help">${linked(A.takes)}</p>
</div></div>
<p class="fl-problem" role="alert" data-failed hidden></p>
<p class="fl-working" data-working role="status" hidden></p>
<div class="fl-acts"><button type="submit" class="btn y" data-send>${A.send}</button><button type="button" class="btn" data-skip>${n > i ? A.skip : A.cancel}</button></div>
</form>`;
}

export const refusedView = (messages, { others = 0 } = {}) => html`<div class="fl-form"><div class="fl-dhead"><h2 id="fl-ah">${A.title}</h2></div>${messages.map((m) => html`<p class="fl-problem">${m}</p>`)}
<div class="fl-acts">${others ? html`<button type="button" class="btn y" data-go>${A.goOn}</button><button type="button" class="btn" data-again>${A.pickOther}</button>` : html`<button type="button" class="btn y" data-again>${A.pickOther}</button>`}<button type="button" class="btn" data-cancel>${A.cancel}</button></div></div>`;

export const ADD_DIALOG = html`<dialog class="fl-dlg fl-adddlg" id="fl-adddlg" aria-labelledby="fl-ah"></dialog>`;
