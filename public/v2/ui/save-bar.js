// R4-V2 P3-B1: the save bar (Settings). It exists only while something is unsaved: count 0 draws nothing.
// Discard is quiet; Save says the count so nobody saves blind. The page re-renders it as the count changes.
import { html } from '../core/dom.js';
import { button, plural } from './button.js';

const TEXT = Object.freeze({
  region: 'Unsaved changes',
  unsaved: { one: '{n} unsaved change', other: '{n} unsaved changes' },
  save: { one: 'Save {n} change', other: 'Save {n} changes' },
  discard: 'Discard',
});

/** saveBar({ count }) */
export function saveBar({ count } = {}) {
  if (!Number.isInteger(count) || count <= 0) return html``;
  return html`<div class="savebar" role="region" aria-label="${TEXT.region}"><p>${plural(count, TEXT.unsaved)}</p><div class="savebar-act">${button({ variant: 'quiet', label: TEXT.discard, action: 'discard' })}${button({ variant: 'neo', label: plural(count, TEXT.save), action: 'save' })}</div></div>`;
}
