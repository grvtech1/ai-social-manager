// UI3 step 8 S4: "Captions and sound" as one closed fold-out. The summary says what is set now in one line; inside are the caption look, the caption place and the
// three sound levels, as they were. A native <details>: no script to open it; the route remembers whether it is open, so a cut does not close it.
import { html } from '../../core/html.js';
import { STRINGS } from '../../strings/en.js';
import { foldLine } from './controls.model.js';
import { placeView, soundView } from './controls.view.js';

const E = STRINGS.edit;
const CAPTIONS = Object.freeze([['clean', E.capClean], ['bold', E.capBold]]);

/** { captions, place, mix, sound, open } -> the fold-out. */
export function foldView({ captions = '', place = 'auto', mix = { voice: 0, music: 0, sfx: 0 }, sound = { music: false, sfx: true }, open = false } = {}) {
  const caps = CAPTIONS.map(([key, name]) => html`<button type="button" data-cap="${key}" aria-pressed="${captions === key ? 'true' : 'false'}">${name}</button>`);
  return html`<details class="efold"${open ? html` open` : ''}>
<summary><b>${E.foldTitle}</b><span class="fl">${foldLine({ captions, place, mix })}</span></summary>
<div class="caps"><p>${E.captions}</p><div class="seg">${caps}</div></div>${placeView(place)}${soundView({ mix, on: sound })}</details>`;
}
