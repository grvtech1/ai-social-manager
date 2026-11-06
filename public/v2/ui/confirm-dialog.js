// confirmDialog (plan 3.2): the one way to ask "are you sure?" in v2. It replaces the browser's built-in confirm box: that blocks the
// page, cannot be styled or tested, and a screen-reader user gets no say in where focus lands. Focus starts on Cancel (X10, and plan 5.3 "a confirm
// defaults to Cancel"), so a stray Enter or Space never confirms. The words come from the caller (strings/en.js); this file has none.
import { createDialog, dialogButton } from './pp-dialog.js';

/**
 * @param {object} o
 * @param {string} o.title
 * @param {string|Node} [o.body]
 * @param {string} o.confirmLabel  e.g. the verb of the action: "Delete video"
 * @param {string} o.cancelLabel
 * @param {boolean} [o.danger]     destructive: alertdialog, red confirm button, the backdrop does not dismiss
 * @param {Element} [o.opener]     where focus returns (default: the focused element)
 * @returns {Promise<boolean>}     true only when the confirm button was used; Esc, Cancel and the backdrop give false
 */
export function confirmDialog({ title, body = '', confirmLabel, cancelLabel, danger = false, opener = null, doc = globalThis.document }) {
  for (const [name, value] of Object.entries({ title, confirmLabel, cancelLabel })) {
    if (typeof value !== 'string' || value.trim() === '') throw new TypeError(`confirmDialog needs ${name}`);
  }
  const cancel = dialogButton(doc, { label: cancelLabel, variant: 'quiet', role: 'cancel', onClick: () => dialog.close(false) });
  const ok = dialogButton(doc, { label: confirmLabel, variant: danger ? 'danger' : 'primary', role: 'confirm', onClick: () => dialog.close(true) });
  const dialog = createDialog({
    doc, title, content: body, footer: [cancel, ok], danger, opener, describeBody: true, initialFocus: '[data-dialog-role="cancel"]',
  });
  return dialog.open().closed.then((result) => result === true);
}
