// UI3, Script screen: "Add a line for something I show", under the lines. Pure: state + ui.addLine in, markup out; every value
// is escaped by core/html.js. Styles: css/script.css (al-). The controller is ctl.add-line.js.
import { html } from '../../core/html.js';
import { fmt } from '../../strings/en.js';
import { ADD_LINE as A, OWN_FILE as O } from '../../strings/en.make-files.js';
import { firstNameOf, hasClosingLine, isFull, mayAddLine, namesOf } from './add-line.model.js';

const off = (on) => (on ? html` disabled` : '');

const nameView = (file, name, busy) => {
  const names = namesOf(file);
  const chosen = name || firstNameOf(file);
  return html`<label class="al-field" for="al-name"><span>${A.name}</span><select id="al-name"${off(busy)}>${chosen ? '' : html`<option value="">${A.nameChoose}</option>`}${names.map((n) => html`<option value="${n}"${n === chosen ? html` selected` : ''}>${n}</option>`)}</select></label>`;
};

function filesView(add, file) {
  if (!add.files.length) return html`<p class="al-note">${A.none} <a class="link" href="#/files">${A.add}</a></p>`;
  return html`<label class="al-field" for="al-file"><span>${A.file}</span><select id="al-file"${off(add.busy)}>${file ? '' : html`<option value="">${A.fileChoose}</option>`}${add.files.map((f) => html`<option value="${f.id}"${f.id === add.assetId ? html` selected` : ''}>${f.name} (${O.kinds[f.kind]})</option>`)}</select></label>
<p class="al-note"><a class="link" href="#/files">${A.add}</a></p>
${file?.url ? html`<div class="al-print">${file.video ? html`<video src="${file.url}" controls preload="metadata" playsinline aria-label="${O.preview}"></video>` : html`<img src="${file.url}" alt="${O.preview}">`}</div>` : ''}`;
}

const askView = () => html`<div class="confirm al-ask" role="alert" tabindex="-1" data-hold="al"><span>${A.ask}</span><div class="acts"><button type="button" class="btn sm" data-al="keep">${A.no}</button><button type="button" class="btn sm k" data-al="yes">${A.yes}</button></div></div>`;

function formView(state, add) {
  const file = add.files.find((f) => f.id === add.assetId) ?? null;
  const lang = state.lang ? html` lang="${state.lang}"` : '';
  const acts = add.ask ? askView()
    : html`<div class="acts"><button type="button" class="btn k" data-al="save"${off(add.busy)}>${add.busy ? A.saving : A.save}</button><button type="button" class="btn sm" data-al="close"${off(add.busy)}>${A.keep}</button></div>`;
  return html`<label class="al-field" for="al-words"><span>${A.words}</span><textarea id="al-words" rows="3"${lang}${off(add.busy)}>${add.words}</textarea></label>
${filesView(add, file)}${file ? nameView(file, add.name, add.busy) : ''}
<p class="al-note">${hasClosingLine(state) ? A.where : A.whereEnd}</p>
<label class="al-field" for="al-note"><span>${A.note}</span><input type="text" id="al-note" maxlength="200" autocomplete="off" value="${add.note}"${off(add.busy)}></label>
${add.error ? html`<p class="say bad" role="alert">${add.error}${add.toEdit ? html` <a class="link" href="#/edit/${encodeURIComponent(add.toEdit)}">Edit</a>` : ''}</p>` : ''}${acts}`;
}

const PHASES = Object.freeze({
  loading: () => html`<p class="say" role="status">${A.loading}</p>`,
  failed: (state, add) => html`<p class="say bad" role="alert">${add.error}</p><div class="acts"><button type="button" class="btn sm" data-al="again">${A.again}</button><button type="button" class="btn sm" data-al="close">${A.keep}</button></div>`,
  ready: formView,
  closed: () => html`<p class="al-note">${A.posted}</p><div class="acts"><button type="button" class="btn sm" data-al="close">${A.keep}</button></div>`,
});

/** The button, or the open slip; what the last save did stands above it. */
export function addLineView(state, { addLine = null, addMessage = '' } = {}) {
  if (!mayAddLine(state)) return '';
  const said = addMessage ? html`<p class="say" role="status" aria-live="polite">${addMessage}</p>` : '';
  if (addLine) return html`${said}<div class="al" role="group" aria-labelledby="al-title"><h4 id="al-title">${A.title}</h4>${PHASES[addLine.phase]?.(state, addLine) ?? ''}</div>`;
  return html`${said}<div class="al-way">${isFull(state) ? html`<p class="al-note">${fmt(A.full)}</p>` : html`<button type="button" class="btn sm" data-al="open">${A.open}</button>`}</div>`;
}
