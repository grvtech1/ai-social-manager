// UI3 step 6: the Record screen's frame (#/record/<id>): back link, title, how to read, the script and the recorder side by side. Pure.
import { html } from '../../core/html.js';
import { icon } from '../../ui/icons.js';
import { RECORD as R, CAPTURE as K } from '../../strings/en.record.js';
import { fmt } from '../../strings/en.js';
import { readView } from './read.view.js';
import { prompterView } from './prompter.view.js';
import { WHOLE } from './capture.model.js';
import { captureView } from './capture.view.js';
import { stageTrackView } from '../post/post.view.js';

const enc = encodeURIComponent;
const top = (id, title) => html`<div class="ptop"><a class="back" href="#/script/${enc(id)}">${icon('back', { small: true })}${R.back}</a><h1 class="vt">${title}</h1>${stageTrackView(1, { links: { 0: `#/script/${enc(id)}` } })}</div>`;

/** A page with one sentence and one way on (no id, a script that did not load, a script with no lines). */
export const plainPage = ({ text, retry = false, id = '' }) => String(html`<div class="wrap rec-page"><div class="board-state" role="alert"><span>${text}</span>${retry ? html`<button type="button" class="btn sm" data-act="reload">${R.retry}</button>` : ''}<a class="btn sm" href="${id ? `#/script/${enc(id)}` : '#/videos'}">${id ? R.toScript : R.back}</a></div></div>`);
export const loadingPage = () => String(html`<div class="wrap rec-page"><p class="board-state" role="status">${R.loading}</p></div>`);
export const failedPage = (why, id) => plainPage({ text: fmt(R.loadFailed, { why }), retry: true, id });

const modes = (mode) => html`<div class="rec-modes" role="group" aria-label="${R.modeName}"><span class="rec-modes-name" aria-hidden="true">${R.modeName}</span>${[['lines', R.modeLines], ['prompter', R.modePrompter]].map(([k, label]) => html`<button type="button" class="btn sm" data-act="mode" data-mode="${k}" aria-pressed="${mode === k ? 'true' : 'false'}">${label}</button>`)}</div>`;

/** The question when he leaves with takes that are not saved: Stay is first and the default. */
export const leaveView = (n) => html`<dialog class="rec-leave" id="rec-dialog" role="alertdialog" aria-labelledby="rec-lt" aria-describedby="rec-lb"><h2 id="rec-lt">${K.leaveTitle}</h2><p id="rec-lb">${fmt(K.leaveBody, { n, takes: n === 1 ? K.leaveTake : K.leaveTakes })}</p><div class="rec-row"><button type="button" class="btn k" data-act="leaveStay">${K.leaveStay}</button><button type="button" class="btn" data-act="leaveGo">${K.leaveGo}</button></div></dialog>`;

const lineOf = (model, pos, ui, st) => (ui.mode === 'prompter' || st.source === 'voice' ? WHOLE : Math.min(pos.index, model.lines.length - 1));

/** The script side: one line at a time, or the scrolling prompter. */
export const scriptPart = ({ id, model, p, pos, ui }) => html`${modes(ui.mode)}${ui.mode === 'prompter' ? prompterView(model, p, ui) : readView({ id, model, pos, ui })}`;

/** The recorder side, with the leave question on top when he is being asked. In the prompter the recorder takes the whole script (WHOLE); one line at a time it takes the line on screen. */
export const sidePart = ({ id, model, st, pos, ui }) => html`${ui.leave ? leaveView(ui.leave) : ''}${captureView(st, lineOf(model, pos, ui, st), { ...ui, id })}`;

/** st = capture state; p = prompter state; pos = { index, total }; ui = { mode, sizeStep, sizeTop, wake, consent, consentMsg, full, fullOk, fullMsg, leave }. */
export function recordView(args) {
  const { id, model, ui } = args;
  return String(html`<div class="wrap rec-page">${top(id, model.title || R.title)}<p class="sr" id="rec-say" role="status" aria-live="polite"></p><div class="rec-found" id="rec-found"></div><div class="rec-before" id="rec-before"></div><div class="rec-grid"><div class="rec-main"><section class="box rec-script" id="rec-script" aria-label="${R.title}">${scriptPart(args)}</section><div class="rec-sheet" id="rec-sheet"></div></div><div id="rec-add"></div><div id="rec-side">${sidePart(args)}</div></div></div>`);
}
