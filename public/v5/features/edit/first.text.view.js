// The first edit in the text: a thin scissor line where lines are out (it opens and shows them), and a small question at
// the end of a line that is asked about. Pure: data in, escaped markup out. No style attribute.
import { html } from '../../core/html.js';
import { icon } from '../../ui/icons.js';
import { FIRST as F } from '../../strings/en.first.js';
import { clockText } from './clock.model.js';
import { counted } from './first.view.js';

const small = (what, label, { mark = '', off = false, more = '' } = {}) => html`<button type="button" class="fe-b" data-first="${what}"${more ? html` aria-label="${label}: ${more}"` : ''}${off ? html` aria-disabled="true"` : ''}>${mark ? icon(mark, { small: true }) : ''}${label}</button>`;

/** The lines of one place, each with its reason, Hear and Put back (words that were in no line have nothing to put back). */
const outLines = (place, first) => html`<div class="fe-open" id="fe-open-${place.key}">${place.lines.map((l) => html`<p><span class="fe-said">${l.text}</span> <span class="fe-why">${F.why[l.why]}</span>${first.locked || l.why === 'unused' ? '' : small(`back:${l.k}`, F.back, { more: l.text })}</p>`)}</div>`;

/** Where lines are out. On the Cuts tab every place stands open, so its row is no button. */
export function scissorView(place, first, { open = place.open, fixed = false } = {}) {
  const row = html`${icon('cut')}<b>${counted('doneOut', place.n)}</b> <span>${clockText(place.seconds)}</span>`;
  return html`${fixed ? html`<p class="fe-cut">${row}</p>` : html`<button type="button" class="fe-cut" data-first="open:${place.key}" aria-expanded="${open ? 'true' : 'false'}"${open ? html` aria-controls="fe-open-${place.key}"` : ''}>${row}</button>`}${open ? outLines(place, first) : ''}`;
}

/** The small question at the end of a line; a press on it shows what he can answer about this one line. */
export function askView(k, { kind, open }) {
  return html` <button type="button" class="fe-doubt" data-first="ask:${k}" aria-expanded="${open ? 'true' : 'false'}">${F.ask[kind]}</button>${open ? html` <span class="fe-one">${small(`cut1:${k}`, F.cutOne)}${small(`keep1:${k}`, F.keep)}</span>` : ''}`;
}
