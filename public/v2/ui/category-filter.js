// R4-V2 P6-B2: the group filter above the Inbox queue (and, later, Ideas): "All 44 · Questions 12 · Corrections 3 ...". A native radio group in the
// segmented-control look, so the arrow keys, the grouping and the checked state are the browser's. Every number is passed in (counts of the same
// queue the page shows), so the filter, the day line and the badge cannot disagree. The legend is read aloud and hidden from the eye.
import { html } from '../core/dom.js';
import { attr } from './button.js';

/** categoryFilter({ name?, label, options: [{ value, label, n }], value }) -> a fieldset of radios; the open group is checked. */
export function categoryFilter({ name = 'cat', label, options = [], value = 'all' } = {}) {
  const items = options.map((o) => html`<label><input type="radio" name="${name}" value="${o.value}"${attr('checked', o.value === value ? true : null)}><span>${o.label} <span class="pp-cat-n">${o.n}</span></span></label>`);
  return html`<fieldset class="seg pp-cats"><legend class="u-sr-only">${label}</legend>${items}</fieldset>`;
}

/** One listener on `root`: a change of a radio called `name` calls onChange(value). Returns the function that takes it off. */
export function bindCategoryFilter(root, onChange, name = 'cat') {
  const on = (e) => { if (e.target?.name === name) onChange(e.target.value); };
  root.addEventListener('change', on);
  return () => root.removeEventListener('change', on);
}
