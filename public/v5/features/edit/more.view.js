// UI3 step 8 S4: the head's More menu. A native <details>: it opens with a click or Enter, closes the same way, and needs no script. The head holds Undo, Redo, the one
// main button and More; what is not needed all the time (Clean up my recording, and why it is off) sits inside. A menu with nothing in it is not drawn.
import { html } from '../../core/html.js';
import { STRINGS } from '../../strings/en.js';

const E = STRINGS.edit;

/** `items` = the markup of each entry (buttons), `note` = a reason shown with them, `open` = he has it open (a redraw of the head keeps it so). '' when there is nothing to show. */
export function moreView({ items = [], note = '', open = false } = {}) {
  if (!items.length) return '';
  return html`<details class="emore"${open ? html` open` : ''}><summary class="btn" id="e-more">${E.more}</summary><div class="emenu">${items}${note}</div></details>`;
}
