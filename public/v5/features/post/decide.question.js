// App v5 (UI3 step 4): the question before Reject or Cancel video, shared by the Post screen's panel and the Review screen's "Change something".
// Pure: models and flow state in, markup out (core/html.js escapes every value). No style attributes: the sizes are in css/post.css.
import { html } from '../../core/html.js';
import { STRINGS, fmt } from '../../strings/en.js';
import { decide as D } from '../../strings/en.decide.js';
import { sentNote } from './decide.model.js';

// While a request is on its way the question's buttons keep the focus: aria-disabled, not disabled (the flow ignores presses then).
export const waiting = (yes) => (yes ? html` aria-disabled="true"` : '');

/** The question before Reject or Cancel video: the keep button comes first and gets the focus. */
export function question(choices, state) {
  const words = D[state.step];
  const note = sentNote(choices.sentTo);
  const field = state.step === 'reject'
    ? html`<label class="fl" for="pd-why">${words.field}</label><textarea class="in" id="pd-why" rows="3" maxlength="500"${state.busy ? html` readonly` : ''}${state.error ? html` aria-invalid="true" aria-describedby="pd-err"` : ''}>${state.reason}</textarea>`
    : '';
  const error = state.error ? html`<p class="say bad" id="pd-err" role="alert">${state.error}</p>` : '';
  return html`<section class="confirm pd-step" role="group" aria-labelledby="pd-h"><b id="pd-h">${words.title}</b><span>${fmt(words.say, { stage: STRINGS.post.stageNames[1] })}</span>${note ? html`<span>${note}</span>` : ''}${field}${error}<div class="acts"><button type="button" class="btn sm pa-btn" data-pd="no"${waiting(state.busy)}>${words.keep}</button><button type="button" class="btn sm k pa-btn" data-pd="go"${waiting(state.busy)}${state.busy ? html` aria-busy="true"` : ''}>${state.busy ? D.working : words.confirm}</button></div></section>`;
}
