// UI3 step 8 S1: the question before Reset, a native <dialog> opened with showModal() (the pattern of the Record screen's leave question).
// Cancel comes first and has the focus: Enter or Esc sends nothing. It says the saved changes of this edit go, and that the undo history goes too.
import { html } from '../../core/html.js';
import { STRINGS } from '../../strings/en.js';

const E = STRINGS.edit;
// It names no number: a Reset keeps what is in his saved video, so a count of cuts could be wrong. The sentence is always true.
export const resetDialogView = ({ busy = false } = {}) => {
  const off = busy ? html` disabled` : '';
  return html`<dialog class="e-reset" id="e-reset-dialog" role="alertdialog" aria-labelledby="e-rt" aria-describedby="e-rb"><h2 id="e-rt">${E.resetTitle}</h2><p id="e-rb">${E.resetLosesNone} ${E.resetKeeps}</p><div class="e-row"><button type="button" class="btn k" data-reset-do="cancel" autofocus${off}>${E.resetCancel}</button><button type="button" class="btn" data-reset-do="go"${off}>${E.reset}</button></div></dialog>`;
};
