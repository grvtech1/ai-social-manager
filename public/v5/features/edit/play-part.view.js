// "Play a part" and "Play what changed" on the Edit screen (pure view): the row under the play bar of his video. No style attribute.
import { html } from '../../core/html.js';
import { fmt } from '../../strings/en.js';
import { PART as P } from '../../strings/en.part.js';

const press = (what, label) => html`<button type="button" class="btn sm" data-part="${what}">${label}</button>`;

/** phase: 'idle', 'first' or 'last' (he presses a sentence), 'chosen'; say: what to do now; time: { from, to, s } of the chosen part; changed: there is a last change to hear; beside: what else stands in this row. */
export function partView({ phase, say = '', time = null, playing = false, changed = false, beside = '' }) {
  if (phase === 'idle') return html`${press('pick', P.open)}${beside}${changed ? press('changed', P.changed) : ''}`;
  if (phase !== 'chosen') return html`<p class="epart-say">${say}</p>${press('clear', P.cancel)}`;
  return html`<p class="epart-say">${fmt(P.chosen, time)}</p>${press('play', playing ? P.stop : P.play)}${press('clear', P.clear)}`;
}
