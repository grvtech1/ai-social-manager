// UI3 step 8 S1: the question before Reset, a native <dialog> opened with showModal() (the pattern of the Record screen's leave question).
// Cancel comes first and has the focus: Enter or Esc sends nothing. It says what is lost (his cuts and other changes) and that the undo history goes too.
import { html } from '../../core/html.js';
import { STRINGS, fmt } from '../../strings/en.js';

const E = STRINGS.edit;
const LIST = new Intl.ListFormat('en', { style: 'long', type: 'conjunction' });

/** "3 cuts and 2 other changes", or '' when nothing can be counted. */
export function lossText(loss) {
  const parts = [
    loss?.cuts ? (loss.cuts === 1 ? E.resetCutOne : fmt(E.resetCutMany, { n: loss.cuts })) : '',
    loss?.other ? (loss.other === 1 ? E.resetOtherOne : fmt(E.resetOtherMany, { n: loss.other })) : '',
  ].filter(Boolean);
  return parts.length ? LIST.format(parts) : '';
}

export const resetDialogView = ({ loss = null, busy = false } = {}) => {
  const what = lossText(loss);
  const off = busy ? html` disabled` : '';
  return html`<dialog class="e-reset" id="e-reset-dialog" role="alertdialog" aria-labelledby="e-rt" aria-describedby="e-rb"><h2 id="e-rt">${E.resetTitle}</h2><p id="e-rb">${what ? fmt(E.resetLoses, { what }) : E.resetLosesNone} ${E.resetKeeps}</p><div class="e-row"><button type="button" class="btn k" data-reset-do="cancel" autofocus${off}>${E.resetCancel}</button><button type="button" class="btn" data-reset-do="go"${off}>${E.reset}</button></div></dialog>`;
};
