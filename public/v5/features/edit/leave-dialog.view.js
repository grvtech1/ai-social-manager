// UI3 step 8 S3 (second review): the question when he leaves the Edit screen while a change is on its way, failed, or not confirmed. A native <dialog> opened with
// showModal() (the pattern of the Reset question). Stay comes first and has the focus: Enter or Esc keeps the page. The route answers the router's leave guard.
import { html } from '../../core/html.js';
import { STRINGS } from '../../strings/en.js';

const E = STRINGS.edit;

export const leaveDialogView = () => html`<dialog class="e-reset" id="e-leave-dialog" role="alertdialog" aria-labelledby="e-lt" aria-describedby="e-lb"><h2 id="e-lt">${E.leaveTitle}</h2><p id="e-lb">${E.leaveBody}</p><div class="e-row"><button type="button" class="btn k" data-leave-do="stay" autofocus>${E.leaveStay}</button><button type="button" class="btn" data-leave-do="go">${E.leaveGo}</button></div></dialog>`;
