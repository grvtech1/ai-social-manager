// UI3 step 8 S4: the small bar under the sentence of the last selected word: "Cut 5 words" (or "Keep 5 words"), hear them, put something over them, and Clear.
// Pure; '' when no word can be changed.
import { html } from '../../core/html.js';
import { STRINGS, fmt } from '../../strings/en.js';
import { FX } from '../../strings/en.effects.js';
import { OVER } from '../../strings/en.over.js';

const E = STRINGS.edit;

const press = (what, name, first = '') => html`<button type="button" class="btn sm${first}" data-sel="${what}">${name}</button>`;

/**
 * `selection` = selection.model.js selectionOf. `over`: the panel of a file over his words asks for words (over.route.js): 'move' = the
 * one that is there goes to these, 'new' = these do not do for one (the panel says why). The bar offers nothing else then. `play`: there is a video to play.
 */
export function selectionBarView({ mode, count }, { over = null, play = true } = {}) {
  if (!mode) return '';
  const words = count === 1 ? E.oneWord : fmt(E.wordCount, { n: count });
  const change = press('apply', fmt(mode === 'cut' ? E.selCut : E.selKeep, { words }), ' k');
  const uses = over === 'move' ? press('over', OVER.moveHere, ' k') : over ? ''
    : html`${change}${mode === 'cut' ? html`${play ? press('play', OVER.play) : ''}${press('over', OVER.open)}${press('fx', FX.add)}` : ''}`;
  return html`<div class="esel" role="group" aria-label="${E.selected}">${uses}${press('clear', E.selClear)}</div>`;
}
