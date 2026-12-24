// UI3 step 4: the hand edit of one script line, under the words of the line. Pure: state + ui in, markup out (core/html.js escapes every value).
// ui: { editLine (the line being edited, or null), editText, editStep ('edit' | 'warn'), editBusy, editError }.
// Classes for css/line-edit.css (part B): .le (the editor), .le-label, .le-text, .le-help, .le-err, .le-acts, .le-open (the button), .le-note.
// The question before saving is the shared strip (.confirm, confirm.view.js) with data-le="confirm" and data-le="cancel".
import { html } from '../../core/html.js';
import { fmt } from '../../strings/en.js';
import { LINE_EDIT as L } from '../../strings/en.line-edit.js';
import { editConfirm } from './line-edit.model.js';
import { confirmView } from './confirm.view.js';

const lang = (l) => (l ? html` lang="${l}"` : '');
const off = (on) => (on ? html` disabled` : '');

function editorView(state, line, { editText = '', editStep = 'edit', editBusy = false, editError = '' }) {
  const asking = editStep === 'warn';
  const actions = asking
    ? confirmView({ ...editConfirm(state), attr: 'le', hold: true, off: editBusy })
    : html`<div class="acts le-acts"><button type="button" class="btn sm k" data-le="save"${off(editBusy)}>${L.save}</button><button type="button" class="btn sm" data-le="cancel"${off(editBusy)}>${L.keep}</button></div>`;
  return html`<div class="le"><label class="le-label" for="le-text">${fmt(L.label, { n: line.n })}</label><textarea id="le-text" class="le-text" rows="3"${lang(state.lang)}${asking ? html` readonly` : ''}${off(editBusy)}>${editText}</textarea><p class="le-help">${L.help}</p>${editError ? html`<p class="le-err" role="alert">${editError}</p>` : ''}${actions}</div>`;
}

/** What goes under the words of a line: the Edit words button, the open editor, or (first line) why there is no button. */
export function lineEditView(state, line, ui = {}) {
  if (line.lineId === state.lines[0]?.lineId) return html`<small class="le-note">${L.hookLine}</small>`;
  // A finished file, or his recording playing: its words are not changed here. Said once, under the first line that could have been edited.
  const why = { baked: L.baked, own: L.ownVoice }[state.voice.kind];
  if (why) return line.lineId === state.lines[1]?.lineId ? html`<small class="le-note">${why}</small>` : '';
  if (ui.editLine === line.lineId) return editorView(state, line, ui);
  return html`<button type="button" class="btn sm le-open" data-edit="${line.lineId}" aria-label="${fmt(L.openAria, { n: line.n })}"${off(!state.canWrite || ui.editBusy === true)}>${L.open}</button>`;
}
