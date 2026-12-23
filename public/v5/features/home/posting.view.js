// App v5 Home: the posting line with "Stop all posts" and its question. The question's words are the Safety screen's own. There is no way to
// start posting again here: that is on the Safety screen, which the line links to. Pure; no style attributes.
import { html } from '../../core/html.js';
import { home } from '../../strings/en.home.js';
import { stopPlan } from '../settings/safety.model.js';

const W = home.posting;
const TONE = Object.freeze({ on: 'ok', loading: '', manual: '', stopped: 'bad', paused: 'warn', check: 'warn', signin: 'warn', unknown: 'warn' });
const TO_SAFETY = new Set(['stopped', 'paused', 'check', 'unknown']);

const askView = () => {
  const plan = stopPlan({ stopped: false, phone: false });
  return html`<div class="confirm" role="alertdialog" aria-labelledby="hp-t" aria-describedby="hp-d"><b id="hp-t">${plan.title}</b><span id="hp-d">${plan.body}</span><div class="acts"><button type="button" class="btn" data-posting="cancel">${plan.cancelLabel}</button><button type="button" class="btn k" data-posting="confirm">${plan.confirmLabel}</button></div></div>`;
};

/** kind = postingState(...); safety = the Safety controller's state { busy, confirm, message }. The stop stays in reach unless posting is stopped. */
export function postingView(kind, { busy = null, confirm = null, message = null } = {}) {
  const locked = Boolean(confirm) || busy === 'stop';
  const stop = kind === 'stopped' ? '' : html`<button type="button" class="stop" data-posting="stop"${locked ? html` aria-disabled="true"` : ''}${busy === 'stop' ? html` aria-busy="true"` : ''}>${busy === 'stop' ? W.stopping : W.stop}</button>`;
  const link = kind === 'signin' ? html`<a class="tlink" href="#/settings/accounts" data-posting="safety">${W.accounts}</a>` : TO_SAFETY.has(kind) ? html`<a class="tlink" href="#/settings/safety" data-posting="safety">${W.safety}</a>` : '';
  // A failed reading is already the line itself ("Could not check"); what is left to say is how a press on Stop ended.
  const said = message && message.tone !== 'ok' && message.kind !== 'readFailed' ? html`<p class="said" role="alert">${message.text}</p>` : '';
  return html`<div class="safe ${TONE[kind]}" role="group" aria-label="${W.title}"><span class="dot" aria-hidden="true"></span><span role="status">${W[kind]}</span>${link}${stop}</div>${confirm ? askView() : ''}${said}`;
}
