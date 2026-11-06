// R4-V2 P3-B1: segmented control = a native radio group (fieldset + legend). Arrow keys, grouping and the checked state are
// the browser's. The legend is read by screen readers and hidden from the eye (u-sr-only); segments are 44 px on touch (CSS).
import { html } from '../core/dom.js';
import { attr } from './button.js';

/** segmented({ name, label, options: [{ value, label, disabled? }], value }) */
export function segmented({ name, label, options = [], value } = {}) {
  const items = options.map((o) => html`<label><input type="radio" name="${name}" value="${o.value}"${attr('checked', o.value === value ? true : null)}${attr('disabled', o.disabled ? true : null)}><span>${o.label}</span></label>`);
  return html`<fieldset class="seg"><legend class="u-sr-only">${label}</legend>${items}</fieldset>`;
}
