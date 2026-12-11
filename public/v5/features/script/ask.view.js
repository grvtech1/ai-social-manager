// App v5 P1B (PR B4): the ask box under the lines. Pure: state + ui in, markup out. Write buttons are disabled on the phone (canWrite false).
import { html } from '../../core/html.js';
import { icon } from '../../ui/icons.js';
import { STRINGS } from '../../strings/en.js';
import { ASK_CHIPS, askConfirm } from './ask.model.js';
import { confirmView } from './confirm.view.js';

const A = STRINGS.script.ask;
const dis = (off) => (off ? html` disabled` : '');

/** ui: { askText, askStep ('edit' | 'warn'), askBusy, askError }. */
export function askView(state, { askText = '', askStep = 'edit', askBusy = false, askError = '', stillWriting = false } = {}) {
  const off = askBusy || stillWriting || !state.canWrite;
  const chips = ASK_CHIPS.map((c, i) => html`<button type="button" class="ask-chip" data-chip="${i}"${dis(off)}>${c.label}</button>`);
  const strip = askStep === 'warn' ? confirmView({ ...askConfirm(state), attr: 'ask' }) : '';
  return html`<div class="ask"><input class="in" id="ask-text" type="text" autocomplete="off" maxlength="600" aria-label="${A.label}" placeholder="${A.placeholder}" value="${askText}"${dis(off || askStep === 'warn')}><span class="chips">${chips}</span><button type="button" class="btn k sq" data-act="ask" aria-label="${A.send}"${dis(off)}>${icon('send', { small: true })}</button></div>
${askBusy ? html`<p class="say" role="status" aria-live="polite">${A.busy}</p>` : ''}${stillWriting ? html`<p class="say" role="status" aria-live="polite">${A.stillWriting} <button type="button" class="btn sm" data-act="reload">${A.reload}</button></p>` : ''}${askError ? html`<p class="say bad" role="alert">${askError}</p>` : ''}${strip}`;
}
