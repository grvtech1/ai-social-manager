// UI3 step 8 S4: the small bar under the sentence of the last selected word: "Cut 5 words" (or "Keep 5 words") and Clear. Pure; '' when no word can be changed.
import { html } from '../../core/html.js';
import { STRINGS, fmt } from '../../strings/en.js';
import { FX } from '../../strings/en.effects.js';

const E = STRINGS.edit;

/** `selection` = selection.model.js selectionOf. */
export function selectionBarView({ mode, count }) {
  if (!mode) return '';
  const words = count === 1 ? E.oneWord : fmt(E.wordCount, { n: count });
  return html`<div class="esel" role="group" aria-label="${E.selected}"><button type="button" class="btn sm k" data-sel="apply">${fmt(mode === 'cut' ? E.selCut : E.selKeep, { words })}</button>${mode === 'cut' ? html`<button type="button" class="btn sm" data-sel="fx">${FX.add}</button>` : ''}<button type="button" class="btn sm" data-sel="clear">${E.selClear}</button></div>`;
}
