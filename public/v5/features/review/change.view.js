// UI3 step 4 (F3): "Change something" on the Review screen. Pure: models and flow state in, markup out (core/html.js escapes every value).
// No style attributes: the sizes are in css/review-change.css. The panel changes nothing by itself: the words and the pictures are links to
// the screens that change them; Reject is the Post screen's own question (features/post/decide.question.js).
import { html } from '../../core/html.js';
import { CHANGE as T } from '../../strings/en.change.js';
import { REMAKE } from '../../strings/en.remake.js';
import { decide as D } from '../../strings/en.decide.js';
import { question } from '../post/decide.question.js';

const NOTE = new Set(['imported', 'animated']); // the Remake panel's own sentence for a video that cannot be made again from a script

/** The place for the button and the panel. The controller fills the body and shows the section once it is mounted. */
// more = "Need another look?" (remake.view.js): it stands inside, out of the way until he opens this or it has something to say.
export const changePanel = (more = '') => html`<section class="box rv-change" data-change-panel hidden>
  <button type="button" class="btn rv-change-open" data-change="open" aria-expanded="false" aria-controls="rv-change-body">${T.open}</button>
  <div id="rv-change-body" data-change-body tabindex="-1" hidden></div>${more ? html`
  <div class="rv-again" data-change-more hidden>${more}</div>` : ''}</section>`;

// data-row marks a row so the controller finds it again after a redraw (it must not be data-change: the click handler reads that).
const row = (key, href, words) => html`<a class="rv-ch-row" href="${href}" data-row="${key}"><b>${words.title}</b><span>${words.say}</span></a>`;

/** The rows that work for this kind of video. A video from a script: Script and Make. From a recording: Edit. Brought in or animated: none. */
function linkRows(made, here, workshop) {
  if (made === 'script') return [row('words', `#/script/${here}`, T.words), row('looks', `#/${workshop}/${here}`, T.looks)];
  if (made === 'recording') return [row('words', `#/edit/${here}`, { title: T.words.title, say: T.wordsEdit }), row('looks', `#/edit/${here}`, T.looks)];
  return [];
}

/** The Reject row: off while a job of the video runs or until the job list was read, like the button on the Post screen. */
function rejectRow(state) {
  const off = state.step ? html` aria-disabled="true"` : state.busy || state.stale || state.jobs !== 'idle' ? html` disabled` : '';
  return html`<button type="button" class="rv-ch-row" data-pd="reject"${off}><b>${T.reject.title}</b><span>${T.reject.say}</span></button>`;
}

/** The open panel. choices = videoChoices(detail); state = the reject flow's state (decide.flow.js). */
export function changeBody({ id, workshop, choices, state, made = workshop === 'edit' ? 'recording' : 'script' }) {
  const here = encodeURIComponent(id);
  const why = choices.reject ? D.jobs[state.jobs] : undefined;
  const wait = why && why !== state.error ? html`<p class="d rv-ch-why">${why}</p>` : '';
  const failure = state.error && !state.step ? html`<p class="say bad" id="pd-err" role="alert" tabindex="-1">${state.error}</p>` : '';
  return html`<div class="rv-ch" role="group" aria-labelledby="rv-ch-h"><h3 class="sh" id="rv-ch-h">${T.title}</h3>
    ${NOTE.has(made) ? html`<p class="rv-ch-note">${REMAKE[made]}</p>` : ''}<div class="rv-ch-list">${linkRows(made, here, workshop)}${choices.reject ? rejectRow(state) : ''}</div>
    ${wait}${state.step ? question(choices, state) : ''}${failure}
    <p class="d rv-ch-foot">${T.foot}</p><div class="rv-ch-acts"><button type="button" class="btn sm" data-change="close">${T.close}</button></div></div>`;
}
