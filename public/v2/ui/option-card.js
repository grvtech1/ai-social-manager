// R4-V2 P3-B1: option card. A native radio or checkbox inside a label, so the browser does the keyboard, the group and the
// state; the card only draws the focus ring and the checked edge (CSS :has). A disabled option uses the native attribute:
// a native input cannot be made inert any other way. Say why with describedBy.
import { html } from '../core/dom.js';
import { attr, icon, oneOf } from './button.js';

/** optionCard({ type: 'radio'|'checkbox', name, value, title, sub?, icon?, checked?, disabled?, describedBy? }) */
export function optionCard(props = {}) {
  const p = props;
  const type = oneOf(p.type, ['radio', 'checkbox'], null);
  if (!type) throw new TypeError('optionCard: type must be radio or checkbox');
  return html`<label class="opt"><input type="${type}" name="${p.name}" value="${p.value}"${attr('checked', p.checked ? true : null)}${attr('disabled', p.disabled ? true : null)}${attr('aria-describedby', p.describedBy)}><span class="opt-body"><span class="opt-title">${icon(p.icon)}${p.title}</span>${p.sub ? html`<span class="opt-sub">${p.sub}</span>` : ''}</span></label>`;
}
