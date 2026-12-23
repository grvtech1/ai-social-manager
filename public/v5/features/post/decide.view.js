// App v5 (UI3 D1b): the markup of the "This video" panel of the Post screen. Pure: models and flow state in, markup out (core/html.js
// escapes every value). No style attributes: the sizes are in css/post.css (.pa-btn is a 44 px target).
import { html } from '../../core/html.js';
import { STRINGS, fmt } from '../../strings/en.js';
import { decide as D } from '../../strings/en.decide.js';
import { checksView } from '../review/review.view.js';
import { sentNote, boxShown } from './decide.model.js';

const R = STRINGS.review;
// The Review screen's sentence for a video that cannot be judged (review.model.js problem).
const PROBLEMS = Object.freeze({ noVideo: R.noVideo, notMade: R.notMade, makeFailed: R.makeFailed, noChecks: R.noChecks });
const off = (yes) => (yes ? html` disabled` : '');
// While a request is on its way the question's buttons keep the focus: aria-disabled, not disabled (the flow ignores presses then).
const waiting = (yes) => (yes ? html` aria-disabled="true"` : '');

/** The question before Reject or Cancel video: the keep button comes first and gets the focus. */
function question(choices, state) {
  const words = D[state.step];
  const note = sentNote(choices.sentTo);
  const field = state.step === 'reject'
    ? html`<label class="fl" for="pd-why">${words.field}</label><textarea class="in" id="pd-why" rows="3" maxlength="500"${state.busy ? html` readonly` : ''}${state.error ? html` aria-invalid="true" aria-describedby="pd-err"` : ''}>${state.reason}</textarea>`
    : '';
  const error = state.error ? html`<p class="say bad" id="pd-err" role="alert">${state.error}</p>` : '';
  return html`<section class="confirm pd-step" role="group" aria-labelledby="pd-h"><b id="pd-h">${words.title}</b><span>${fmt(words.say, { stage: STRINGS.post.stageNames[1] })}</span>${note ? html`<span>${note}</span>` : ''}${field}${error}<div class="acts"><button type="button" class="btn sm pa-btn" data-pd="no"${waiting(state.busy)}>${words.keep}</button><button type="button" class="btn sm k pa-btn" data-pd="go"${waiting(state.busy)}${state.busy ? html` aria-busy="true"` : ''}>${state.busy ? D.working : words.confirm}</button></div></section>`;
}

/** The Reject and Cancel video buttons (only where offered), the open question, or what went wrong. */
export function actsView(choices, state) {
  // With a question open they are aria-disabled, so a second press still arrives (and goes to the keep button). Otherwise off is off.
  const locked = state.step ? waiting(true) : off(state.busy || state.stale);
  // A page that could not be read again keeps the buttons it had, switched off. Reject waits for the job list.
  const buttons = ['reject', 'cancel'].filter((kind) => choices[kind] && (kind !== 'reject' || state.jobs === 'idle'));
  const why = choices.reject ? D.jobs[state.jobs] : undefined;
  const noReject = why && why !== state.error ? html`<p class="d">${why}</p>` : '';
  const row = buttons.length
    ? html`<div class="pd-acts">${buttons.map((kind) => html`<button type="button" class="btn sm pa-btn" data-pd="${kind}"${locked}>${D[kind].button}</button>`)}</div>`
    : '';
  const failure = state.error && !state.step ? html`<p class="say bad" id="pd-err" role="alert" tabindex="-1">${state.error}</p>` : '';
  return html`${row}${noReject}${state.step ? question(choices, state) : ''}${failure}`;
}

/** The place for the Approve box with the checks above it, or why there is no box. review = the Review screen's model, or null. */
function approvePart(review) {
  if (!review) return '';
  if (!boxShown(review)) return html`<p class="say bad">${review.problem ? PROBLEMS[review.problem] : R.missingFile}</p>`;
  const exact = review.versionNo ? fmt(R.exact, { n: review.versionNo }) : R.exactNoNo;
  return html`<p class="d">${exact}</p>${checksView(review, { inBox: true, done: false })}<div id="p-approve"></div>`;
}

/** The whole panel, or nothing when there is nothing to say or do. choices = videoChoices(detail); error = the flow's sentence. */
export function panelView(choices, review, error = '') {
  if (!choices.review && !choices.reject && !choices.cancel && !choices.stopped && !error) return '';
  const note = choices.stopped ? sentNote(choices.sentTo) : '';
  const stopped = choices.stopped
    ? html`<p class="line">${D.stopped[choices.stopped]}</p>${note ? html`<p class="line">${note}</p>` : ''}<p class="pd-acts"><a class="btn sm pa-btn" href="#/videos">${D.stopped.videos}</a></p>`
    : '';
  return html`<section class="box pdecide" aria-labelledby="pd-title"><h3 class="sh" id="pd-title">${D.title}</h3>${stopped}${approvePart(review)}<div id="p-decide-acts"></div></section>`;
}
