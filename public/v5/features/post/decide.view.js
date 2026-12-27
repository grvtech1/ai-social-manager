// App v5 (UI3 D1b): the markup of the "This video" panel of the Post screen. Pure: models and flow state in, markup out (core/html.js
// escapes every value). No style attributes: the sizes are in css/post.css (.pa-btn is a 44 px target).
import { html } from '../../core/html.js';
import { STRINGS, fmt } from '../../strings/en.js';
import { decide as D } from '../../strings/en.decide.js';
import { problemsView } from '../review/checks.view.js';
import { sentNote, boxShown } from './decide.model.js';
import { question, waiting } from './decide.question.js';

const R = STRINGS.review;
// The Review screen's sentence for a video that cannot be judged (review.model.js problem).
const PROBLEMS = Object.freeze({ noVideo: R.noVideo, notMade: R.notMade, makeFailed: R.makeFailedPost, noChecks: R.noChecks });
const off = (yes) => (yes ? html` disabled` : '');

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

/**
 * The Approve box under the head of the page, for a video whose OK ended (head.model.js): the checks that found something, then
 * the box; or why there is no box. review = the Review screen's model, or null.
 */
export function againView(review) {
  if (!review) return '';
  if (!boxShown(review)) return html`<p class="say bad pd-again">${review.problem ? PROBLEMS[review.problem] : R.missingFile}</p>`;
  const exact = review.versionNo ? fmt(R.exact, { n: review.versionNo }) : R.exactNoNo;
  return html`<div class="pd-again"><p class="d">${exact}</p>${problemsView(review)}<div id="p-approve"></div></div>`;
}

/**
 * "This video" at the end of the page: Reject and Cancel video in one folded line. A rejected or cancelled video: who may still
 * have it and the way out (the head says what happened). Nothing when there is nothing to do. error = the flow's sentence.
 */
export function panelView(choices, error = '') {
  if (choices.stopped) {
    const note = sentNote(choices.sentTo);
    return html`<section class="box pdecide" aria-label="${D.title}">${note ? html`<p class="line">${note}</p>` : ''}<p class="pd-acts"><a class="btn sm pa-btn" href="#/videos">${D.stopped.videos}</a></p><div id="p-decide-acts"></div></section>`;
  }
  if (!choices.reject && !choices.cancel && !error) return '';
  const offered = D.sum[choices.reject && choices.cancel ? 'both' : choices.reject ? 'reject' : 'cancel'];
  return html`<details class="box pdecide post-fold"${error ? html` open` : ''}><summary><b>${D.title}</b> <span>${offered}</span></summary><div id="p-decide-acts"></div></details>`;
}
