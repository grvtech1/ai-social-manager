// UI3 step 6: one line of the script in large type, with its stress words, pauses, energy and pace. Pure: model in, markup out.
import { html } from '../../core/html.js';
import { icon } from '../../ui/icons.js';
import { RECORD as R, CAPTURE as K } from '../../strings/en.record.js';
import { fmt } from '../../strings/en.js';
import { frames, filmMode, isDone } from './read.model.js';

/** Stressed words are bold and underlined, a pause is the word "pause" in a box: no meaning rests on colour alone. */
const mark = (part) => (part.pause
  ? html`<span class="rec-pause" data-pause="${part.pause}">${part.pause === 'long' ? R.longPause : R.pause}</span>`
  : part.stress ? html`<strong class="rec-stress">${part.word}</strong>` : part.word);
export const marked = (parts) => parts.map((p, i) => html`${i ? ' ' : ''}${mark(p)}`);
/** The words of one line as text or as marked parts. */
export const lineText = (model, i) => (model.cues[i]?.parts ? marked(model.cues[i].parts) : model.lines[i]);

const how = (cue) => [cue.energy && R.energy[cue.energy], cue.pace && cue.pace !== 'normal' && R.pace[cue.pace], cue.tone].filter(Boolean).join(', ');
export const cueLine = (cue) => (cue && how(cue) ? html`<p class="rec-cue">${fmt(R.cue, { how: how(cue) })}</p>` : '');

function where({ index, total }) {
  const count = html`<p class="rec-count" id="rec-count" role="status">${fmt(R.lineOf, { n: Math.min(index + 1, total), total })}</p>`;
  if (filmMode(total) === 'bar') return html`${count}<progress class="rec-progress" value="${index}" max="${total}" aria-label="${R.filmLabel}"></progress>`;
  return html`${count}<ol class="rec-film" aria-label="${R.filmLabel}">${frames({ index, total }).map((f) => html`<li class="rec-frame is-${f}"></li>`)}</ol>`;
}

const sizeGroup = (step, top) => html`<div class="rec-size" role="group" aria-label="${R.smallerName} / ${R.largerName}">
<button type="button" class="btn sm rec-a-small" data-act="sizeDown" aria-label="${R.smallerName}" aria-keyshortcuts="-"${step <= 0 ? html` disabled` : ''}>${R.smaller}</button>
<button type="button" class="btn sm rec-a-big" data-act="sizeUp" aria-label="${R.largerName}" aria-keyshortcuts="+"${step >= top ? html` disabled` : ''}>${R.larger}</button></div>`;

/** The reading area. `pos` = { index, total }; `ui` = { sizeStep, sizeTop, wake }. */
export function readView({ id, model, pos, ui }) {
  if (isDone(pos)) {
    return html`<div class="rec-read" data-size="${ui.sizeStep}">${where(pos)}<h2 class="rec-done">${R.doneTitle}</h2><p class="rec-sub">${R.doneBody}</p>
<div class="rec-nav"><button type="button" class="btn" data-act="back" aria-keyshortcuts="ArrowLeft">${icon('back', { small: true })}${R.readAgain}</button>${ui.wayOn?.make ? html`<a class="btn k" href="#/make/${encodeURIComponent(id)}">${K.toMake}${icon('arrow', { small: true })}</a>` : ''}${ui.wayOn?.edit || !ui.wayOn?.make ? html`<a class="btn k" href="#/edit/${encodeURIComponent(id)}">${R.toEdit}${icon('arrow', { small: true })}</a>` : ''}</div></div>`;
  }
  const i = pos.index;
  const after = model.lines[i + 1];
  return html`<div class="rec-read" data-size="${ui.sizeStep}">${where(pos)}${cueLine(model.cues[i])}
<p class="rec-line" id="rec-line"${model.lang ? html` lang="${model.lang}"` : ''}>${lineText(model, i)}</p>
${after ? html`<p class="rec-next" aria-hidden="true"><span>${R.nextUp}</span> ${after}</p>` : ''}
${model.hasMarks ? html`<p class="rec-legend">${R.legend}</p>` : ''}${sizeGroup(ui.sizeStep, ui.sizeTop)}
<div class="rec-nav">${i > 0 ? html`<button type="button" class="btn" data-act="back" aria-keyshortcuts="ArrowLeft">${icon('back', { small: true })}${R.back1}</button>` : ''}<button type="button" class="btn k" data-act="next" aria-keyshortcuts="ArrowRight">${R.next1}${icon('arrow', { small: true })}</button></div>
<p class="rec-hint">${ui.wake === 'on' ? R.wakeOn : ui.wake === 'off' ? R.wakeOff : ''} ${R.placeKept}</p><p class="rec-hint rec-keys">${R.keys}</p></div>`;
}
