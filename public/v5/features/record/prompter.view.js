// UI3 step 6: the scrolling prompter: the whole script in large type, and the buttons that start, slow, mirror and enlarge it. Pure.
import { html } from '../../core/html.js';
import { icon } from '../../ui/icons.js';
import { RECORD } from '../../strings/en.record.js';
import { fmt } from '../../strings/en.js';
import { SPEEDS } from './prompter.model.js';
import { lineText, cueLine } from './read.view.js';

const P = RECORD.prompter;

/** The text itself (the scrolling box). */
export const prompterText = (model, { mirror, sizeStep }) => html`<div class="rec-ptext${mirror ? ' is-mirrored' : ''}" id="rec-ptext" data-size="${sizeStep}" tabindex="0" role="region" aria-label="${P.label}"${model.lang ? html` lang="${model.lang}"` : ''}>
<div class="rec-ppad">${model.lines.map((_, i) => html`<div class="rec-pline">${cueLine(model.cues[i])}<p>${lineText(model, i)}</p></div>`)}<p class="rec-pend">${P.atEnd}</p></div></div>`;

/** The controls under it. `p` = the prompter state; `ui` = { full, fullOk }. */
export function prompterControls(p, ui) {
  return html`<div class="rec-pbar" role="group" aria-label="${P.label}">
<button type="button" class="btn k" data-act="ptoggle"${p.reduced ? html` disabled aria-describedby="rec-reduced"` : ''}>${icon(p.running ? 'pause' : 'play', { small: true })}${p.running ? P.stop : P.start}</button>
<button type="button" class="btn" data-act="pslower"${p.speed <= 0 ? html` disabled` : ''}>${P.slower}</button>
<button type="button" class="btn" data-act="pfaster"${p.speed >= SPEEDS.length - 1 ? html` disabled` : ''}>${P.faster}</button>
<span class="rec-speed" role="status">${fmt(P.speed, { n: p.speed + 1, total: SPEEDS.length })}</span>
<button type="button" class="btn" data-act="pup">${P.up}</button><button type="button" class="btn" data-act="pdown">${P.down}</button>
<button type="button" class="btn" data-act="sizeDown" aria-label="${RECORD.smallerName}">${RECORD.smaller}</button><button type="button" class="btn" data-act="sizeUp" aria-label="${RECORD.largerName}">${RECORD.larger}</button>
<button type="button" class="btn" data-act="pmirror" aria-pressed="${p.mirror ? 'true' : 'false'}">${p.mirror ? P.mirrorOn : P.mirror}</button>
<button type="button" class="btn" data-act="pfull" aria-pressed="${ui.full ? 'true' : 'false'}"${ui.fullOk ? '' : html` aria-disabled="true" aria-describedby="rec-fullno"`}>${ui.full ? P.fullOff : P.full}</button>
<button type="button" class="btn" data-act="ptop">${P.top}</button></div>
${p.reduced ? html`<p class="rec-hint" id="rec-reduced">${P.reduced}</p>` : ''}${ui.fullOk ? '' : html`<p class="rec-hint" id="rec-fullno">${P.fullNo}</p>`}${ui.fullMsg ? html`<p class="rec-hint" role="status">${ui.fullMsg}</p>` : ''}
<p class="rec-hint rec-keys">${P.keys}</p>`;
}

export const prompterView = (model, p, ui) => html`<div class="rec-prompter" id="rec-stage">${prompterText(model, { mirror: p.mirror, sizeStep: ui.sizeStep })}${prompterControls(p, ui)}</div>`;
