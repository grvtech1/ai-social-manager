// UI3 D1c: the question box of "Post it now" and of the Facebook cut. Pure: words in, markup out. The safe button comes first; while the
// request is on its way both are aria-disabled, so they keep the focus (the flow ignores presses then).
import { html } from '../../core/html.js';

export function askView({ name, attr, title, lines, keep, confirm, working, busy = false }) {
  const wait = busy ? html` aria-disabled="true"` : '';
  return html`<section class="confirm ${name}" role="group" aria-labelledby="${name}-h"><b id="${name}-h">${title}</b>${lines.filter(Boolean).map((line) => html`<span>${line}</span>`)}<div class="acts"><button type="button" class="btn sm pa-btn" data-${attr}="no"${wait}>${keep}</button><button type="button" class="btn sm k pa-btn" data-${attr}="go"${wait}${busy ? html` aria-busy="true"` : ''}>${busy ? working : confirm}</button></div></section>`;
}
