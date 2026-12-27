// UI3 "Your files": recording the screen, the inside of its <dialog>. Pure HTML. The player is drawn apart (once for a
// recording), so a press elsewhere does not restart it.
import { html } from '../../core/html.js';
import { icon } from '../../ui/icons.js';
import { fmt } from '../../strings/en.js';
import { RECORDING as R } from '../../strings/en.files-more.js';
import { clockOf, fileNameOf } from './record.model.js';

export const RECORD_DIALOG = html`<dialog class="fl-dlg fl-recdlg" id="fl-recdlg" aria-labelledby="fl-rec-h"><div class="fl-dhead"><h2 id="fl-rec-h">${R.title}</h2></div>
<p class="fl-stays">${R.stays}</p><div class="fl-rec-video" id="fl-recvideo" hidden></div><div id="fl-recbody"></div><p class="sr" id="fl-recsay" role="status"></p></dialog>`;

export const playerView = (src) => html`<video src="${src}" controls preload="metadata" playsinline aria-label="${R.player}"></video>`;

/** What went wrong, in words that say what to do next. */
export function problemText(problem) {
  if (!problem) return '';
  if (problem.code === 'tooBig') return fmt(R.problems.tooBig, { size: Math.round(problem.bytes / 1e6) });
  return fmt(R.problems[problem.code] ?? R.problems.failed, { why: problem.why ?? '' }).replace(/\s{2,}/g, ' ');
}

const problemLine = (problem) => (problem ? html`<p class="fl-problem" role="alert">${problemText(problem)}</p>` : '');
const acts = (...buttons) => html`<div class="fl-acts">${buttons}</div>`;
const button = (act, label, { main = false, off = false, busy = false } = {}) => html`<button type="button" class="btn${main ? ' y' : ''}" data-rec="${act}" data-focus="rec:${act}"${off || busy ? html` aria-disabled="true"` : ''}${busy ? html` aria-busy="true"` : ''}>${label}</button>`;

/** `ui` = { dropping: his "Throw it away" is being asked, url: the recording's blob: address, elapsed: ms }. */
export function recordBodyView(state, { dropping = false, url = '', elapsed = 0 } = {}) {
  const { phase, problem } = state;
  if (phase === 'idle' || phase === 'saved') {
    return html`<div class="fl-rec-text"><p>${R.how}</p><p class="fl-help">${R.care}</p></div>${problemLine(problem)}${acts(button('start', R.start, { main: true }), button('close', R.close))}`;
  }
  if (phase === 'asking') return html`<div class="fl-rec-text"><p class="fl-working">${R.asking}</p></div>${acts(button('close', R.close))}`;
  if (phase === 'recording' || phase === 'stopping') {
    const part = state.surface !== 'monitor';
    return html`<div class="fl-rec-live"><span class="fl-rec-dot" aria-hidden="true"></span><p>${part ? R.runningPart : R.running}</p><b class="fl-rec-clock" id="fl-recclock" aria-hidden="true">${clockOf(elapsed)}</b></div>
${part ? html`<p class="fl-rec-note">${R.part}</p>` : ''}${problemLine(problem)}${acts(phase === 'stopping' ? button('stop', R.stopping, { main: true, busy: true }) : button('stop', R.stop, { main: true }))}`;
  }
  const saving = phase === 'saving';
  const copy = html`<a class="btn" href="${url}" download="${fileNameOf(state.type, state.startedAt)}" data-focus="rec:copy">${icon('upload')}${R.copy}</a>`;
  if (dropping && !saving) {
    return html`<div class="fl-rec-ask" role="group" aria-labelledby="fl-rec-q"><p id="fl-rec-q">${R.dropAsk}</p>${acts(button('keep', R.keep, { main: true }), button('drop', R.dropYes))}</div>`;
  }
  return html`<div class="fl-rec-text">${state.atLimit ? html`<p class="fl-rec-note">${R.limit}</p>` : ''}${saving ? html`<p class="fl-working">${R.working}</p><span class="fl-busy" aria-hidden="true"></span>` : html`<p>${R.watch}</p>`}</div>
${problemLine(problem)}${acts(button('save', saving ? R.saving : R.save, { main: problem?.code !== 'tooBig', busy: saving, off: problem?.code === 'tooBig' }), copy, saving ? '' : button('ask-drop', R.drop))}`;
}
