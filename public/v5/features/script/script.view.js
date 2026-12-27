// App v5 P1B (PR B4): the whole Script screen as markup. Pure: state (script.data.js fromLooks) + ui in, markup out.
// ui (all optional): menu, lineErrors, lineBusy, planning, undone, hookStep, hookBusy, hookMessage, hookError,
// askText, askStep, askBusy, askError, stateBusy, editLine, editText, editStep, editBusy, editError, editMessage, old (versions.view.js), ways (ways.view.js), tell (tell.view.js), two (two.view.js), addLine, addMessage (add-line.view.js). The route (P1B B5) keeps `ui` and redraws.
import { html } from '../../core/html.js';
import { icon } from '../../ui/icons.js';
import { STRINGS } from '../../strings/en.js';
import { ENTRY } from '../../strings/en.record.js';
import { stageTrackView } from '../post/post.view.js';
import { headline, lookNotes } from './lines.model.js';
import { makeHref } from './script.data.js';
import { stateModel } from './states.model.js';
import { linesView, lookNotesView } from './lines.view.js';
import { hooksView } from './hooks.view.js';
import { askView } from './ask.view.js';
import { askConfirm } from './ask.model.js';
import { OLD_QUIET } from './versions.model.js';
import { versionsView } from './versions.view.js';
import { tellView } from './tell.view.js';
import { twoView } from './two.view.js';
import { stateView } from './state.view.js';
import { addLineView } from './add-line.view.js';

const S = STRINGS.script;

/** Back to My videos, the video title and the stage track with Script as the current step. */
export const scriptTopView = ({ title, lang }) => html`<div class="ptop"><a class="back" href="#/videos">${icon('back', { small: true })}${S.back}</a><h1 class="vt"${lang ? html` lang="${lang}"` : ''}>${title}</h1>${stageTrackView(0)}</div>`;

/** "Your script", the headline, who makes the video (text only: nothing to switch yet) and Next: Make. */
function headView(state, id) {
  const made = state.madeAs === 'face' ? S.madeFace : S.madeAi;
  const off = !state.canWrite;
  const record = `#/record/${encodeURIComponent(id)}`;
  // his script with nothing recorded: recording is the next step and Make is the other way on (not on the phone, where nothing is changed)
  const toRecord = state.recordNext && !off;
  const entry = toRecord ? '' : html`<a class="link" href="#/record/${encodeURIComponent(id)}">${ENTRY.script}</a>`; // one button, the other way is text
  const nextStep = toRecord
    ? html`<button type="button" class="link" data-act="next">${S.otherWays}</button>`
    : off ? html`<a class="btn" href="${makeHref(id)}">${S.seeMake}</a>`
      : html`<button type="button" class="btn k" data-act="next">${S.next}${icon('arrow', { small: true })}</button>`;
  const recordStep = toRecord ? html`<a class="btn k" href="${record}">${S.nextRecord}${icon('arrow', { small: true })}</a>` : '';
  return html`<section class="shead"><div><h2>${S.heading}</h2><p class="line">${headline(state)} · ${S.sub}</p></div>
<div class="acts"><span class="made">${S.madeAs} <b>${made}</b></span>${toRecord ? recordStep : nextStep}${toRecord ? nextStep : entry}${off ? html`<p class="why laptop" role="status">${S.laptop}</p>` : ''}</div></section>`;
}

export function scriptView(state, ui = {}, { id }) {
  const top = scriptTopView(state);
  const model = stateModel(state.script, { id, lineCount: state.lines.length });
  if (model) {
    const strip = ui.fixStep === 'warn' ? askConfirm(state) : null;
    return html`<div class="script-page">${top}${stateView(model, { busy: ui.stateBusy === true, canWrite: state.canWrite, locked: ui.stillWriting === true, error: ui.stateError ?? '', strip })}</div>`;
  }
  const notes = lookNotes(state, { planning: ui.planning === true, undone: ui.undone === true });
  return html`<div class="script-page">${top}${headView(state, id)}
<div class="sgrid">${hooksView(state, ui)}<section class="lpanel" aria-labelledby="ln-title"><div class="lh"><h3 id="ln-title">${S.linesTitle}</h3><span class="muted">${S.timesNote}</span></div>
${lookNotesView(notes, { canWrite: state.canWrite })}${ui.noteMessage ? html`<p class="say" role="status" aria-live="polite">${ui.noteMessage}</p>` : ''}${ui.noteError ? html`<p class="say bad" role="alert">${ui.noteError}</p>` : ''}${ui.editMessage ? html`<p class="say" role="status" aria-live="polite">${ui.editMessage}</p>` : ''}${linesView(state, ui)}${addLineView(state, ui)}${askView(state, ui)}</section></div>${twoView(state, ui.two, { under: tellView(ui.tell, 'two') })}${versionsView(state, ui.old ?? OLD_QUIET, { id, under: tellView(ui.tell, 'old') })}</div>`;
}
