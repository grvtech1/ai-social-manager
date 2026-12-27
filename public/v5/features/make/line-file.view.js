// UI3, "Use my own file": the button on a line and the inside of its <dialog>. Pure: state + ui.file in, markup out, every
// value escaped by core/html.js. The dialog is drawn in four parts (head, what he sees, the fields, the foot), so that the
// player is not made again while he types. Styles: css/make-files.css.
import { html } from '../../core/html.js';
import { toEditView } from '../script/ways.view.js';
import { fmt } from '../../strings/en.js';
import { OWN_FILE as O } from '../../strings/en.make-files.js';
import { offAttr } from './off.js';
import { FITS, filesFor, isPosted, firstName, fitShown, lengthSentences, limitOf, namesFor, playsText } from './line-file.model.js';

export const DIALOG = html`<dialog class="lf-dlg" id="lf-dlg" aria-labelledby="lf-title"><div id="lf-head"></div><div id="lf-see"></div><div id="lf-form"></div><div id="lf-foot"></div></dialog>`;

/** The button in the shot's side box, and what the last send did. Off on the phone, like every change. */
export function fileButton(state, line, done = '') {
  const posted = isPosted(state.itemState);
  return html`<div class="lf-way"><button type="button" class="btn sm" data-lf="open"${offAttr(!state.canWrite || posted)}>${O.open}</button>${posted ? html`<p class="mk-why">${O.posted}</p>` : ''}${done ? html`<p class="lf-done" role="status">${done}</p>` : ''}</div>`;
}

export const headView = (line, file) => (file ? html`<div class="lf-top"><h2 id="lf-title">${fmt(O.title, { n: line?.n ?? '' })}</h2><button type="button" class="btn sm q" data-lf="close">${O.close}</button></div>
${file.phase === 'ready' ? html`<p class="lf-plays">${fmt(O.plays, { what: playsText(file.scene) })}</p>` : ''}` : '');

const problem = (file) => (file.error ? html`<p class="lf-bad" role="alert">${file.error}${toEditView(file)}${file.fix ? html` <span>${file.fix}</span>` : ''}</p>` : '');

const fileRow = (f, chosen) => html`<li><label class="lf-file${f.id === chosen ? ' on' : ''}"><input type="radio" name="lf-file" value="${f.id}" data-lfpick="${f.id}"${f.id === chosen ? html` checked` : ''}><span class="lf-name">${f.name}</span><span class="lf-kind">${O.kinds[f.kind]}${f.day ? html` · ${f.day}` : ''}</span></label></li>`;

/** The list of the files that may go on this line, and the one he chose, to see and hear. */
export function seeView(file) {
  if (!file || file.phase !== 'ready') return '';
  const files = filesFor(file.files, file.scene);
  const chosen = files.find((f) => f.id === file.assetId) ?? null;
  const limit = limitOf(file.scene);
  return html`${limit ? html`<p class="lf-note">${limit}</p>` : ''}${files.length ? html`<fieldset class="lf-list"><legend>${O.choose}</legend><ul>${files.map((f) => fileRow(f, file.assetId))}</ul></fieldset>` : html`<p class="lf-empty">${O.none}</p>`}
<p class="lf-add"><a class="link" href="#/files">${O.add}</a> <span>${O.addAfter}</span></p>
${chosen?.url ? html`<div class="lf-print">${chosen.video ? html`<video class="lf-video" src="${chosen.url}" controls preload="metadata" playsinline aria-label="${O.preview}"></video>` : html`<img src="${chosen.url}" alt="${O.preview}">`}</div>` : ''}`;
}

const timeField = (which, label, use, value) => html`<div class="lf-time"><label for="lf-${which}">${label}</label><div><input type="text" inputmode="decimal" autocomplete="off" id="lf-${which}" data-lffield="${which}" value="${value}" aria-describedby="lf-ends"><button type="button" class="btn sm" data-lf="at-${which}">${use}</button></div></div>`;

function nameView(file, f) {
  const names = namesFor(file.scene, f);
  if (!names.length) return html`<p class="lf-fixed">${O.nameFixed[f.kind]}</p>`;
  const chosen = file.name || firstName(file.scene, f);
  return html`<label class="lf-field" for="lf-name"><span>${O.name}</span><select id="lf-name" data-lffield="name">${chosen ? '' : html`<option value="">${O.nameChoose}</option>`}${names.map((n) => html`<option value="${n}"${n === chosen ? html` selected` : ''}>${n}</option>`)}</select></label>`;
}

const fitView = (file, f) => (fitShown(file.scene, f) ? html`<label class="lf-field" for="lf-fit"><span>${O.fit}</span><select id="lf-fit" data-lffield="fit">${FITS.map((k) => html`<option value="${k}"${k === file.fit ? html` selected` : ''}>${O.fits[k]}</option>`)}</select></label>` : '');

/** Where it starts and ends, what it is, and what happens when it is longer or shorter than the line. */
export function formView(file) {
  if (!file || file.phase !== 'ready') return '';
  const f = filesFor(file.files, file.scene).find((x) => x.id === file.assetId);
  if (!f) return '';
  const times = f.video ? html`<div class="lf-times">${timeField('start', O.start, O.useStart, file.start)}${timeField('end', O.end, O.useEnd, file.end)}</div><p class="lf-note" id="lf-ends">${O.endsHint}${file.duration ? html` ${fmt(O.long, { s: Math.round(file.duration * 10) / 10 })}` : ''}</p>` : '';
  return html`${times}${nameView(file, f)}${fitView(file, f)}<div class="lf-length">${lengthSentences(file.scene, f).map((t) => html`<p>${t}</p>`)}</div>${f.checked || f.kind !== 'screen_recording' && f.kind !== 'screenshot' ? '' : html`<p class="lf-warn">${O.notChecked}</p>`}`;
}

/** The one press that sends, or the question first when the video has his OK. */
export function footView(file) {
  if (!file) return '';
  if (file.phase === 'loading') return html`<p class="lf-note" role="status">${O.loading}</p>`;
  if (file.phase === 'failed') return html`${problem(file)}<div class="lf-acts"><button type="button" class="btn sm" data-lf="again">${O.again}</button></div>`;
  if (file.ask) {
    return html`<div class="confirm lf-ask" role="alertdialog" aria-label="${O.send}" aria-describedby="lf-ask-say"><p id="lf-ask-say">${O.ask}</p><div class="acts"><button type="button" class="btn sm" data-lf="cancel">${O.no}</button><button type="button" class="btn sm k" data-lf="yes">${O.yes}</button></div></div>`;
  }
  return html`${problem(file)}<div class="lf-acts"><button type="button" class="btn k" data-lf="send"${offAttr(false, file.busy)}>${file.busy ? O.sending : O.send}</button></div>`;
}
