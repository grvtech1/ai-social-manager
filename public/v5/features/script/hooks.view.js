// App v5 P1B (PR B4): the hooks panel (left of the Script screen). Pure: state + ui in, markup out.
// ui: { hookStep (the index waiting for his OK, 'undo' when it is the Undo of the AI pick, or null), hookBusy, hookMessage, hookError }.
import { html } from '../../core/html.js';
import { aiPick } from '../../ui/ai-pick.js';
import { STRINGS } from '../../strings/en.js';
import { hookAdvice, hookCards, hookNext, hookNote, hookConfirm } from './hooks.model.js';
import { confirmView } from './confirm.view.js';
import { HOOK_ADVICE } from '../../strings/en.hook-advice.js';

const H = STRINGS.script.hooks;
const lang = (l) => (l ? html` lang="${l}"` : '');

const cardView = (c, state, off) => html`<button type="button" class="hk${c.on ? ' on' : ''}" data-hook="${c.index}" aria-pressed="${c.on ? 'true' : 'false'}"${off ? html` disabled` : ''}><span class="tx"${lang(state.lang)}>${c.text}</span>${c.checks ? html`<span class="sc">${c.checks}</span>` : ''}${c.take ? html`<span class="take">${HOOK_ADVICE.tag}</span>` : ''}${c.why ? html`<span class="why">${c.why}</span>` : ''}${c.answersIt ? html`<span class="mine">${H.answersIt}</span>` : ''}${c.answer ? html`<span class="why"${lang(state.lang)}>${c.answer}</span>` : ''}${c.overTime ? html`<span class="late">${c.overTimeText}</span>` : ''}${c.supported ? '' : html`<span class="late">${c.unsupportedText}</span>`}</button>`;

export function hooksView(state, { hookStep = null, hookBusy = false, hookMessage = '', hookError = '' } = {}) {
  const note = hookNote(state);
  const cards = hookCards(state);
  const off = hookBusy || !state.canWrite;
  const strip = hookStep !== null ? hookConfirm(state) : null;
  const next = hookNext(state);
  const advice = hookAdvice(state);
  return html`<section class="hpanel" aria-labelledby="hk-title"><h3 id="hk-title">${H.title}</h3>${note ? aiPick({ reason: note.reason, undoId: state.canWrite ? note.undoId : null }) : ''}${advice ? html`<p class="hk-advice">${advice.text}</p>` : ''}
<div class="hooks">${cards.length ? cards.map((c) => cardView(c, state, off)) : html`<p class="empty">${H.empty}</p>`}</div>
${next ? html`<p class="say" role="status">${next.line}</p>` : ''}${strip ? confirmView({ ...strip, attr: 'hk', hold: true }) : ''}${hookMessage ? html`<p class="say" role="status" aria-live="polite">${hookMessage}</p>` : ''}${hookError ? html`<p class="say bad" role="alert">${hookError}</p>` : ''}
${state.title ? html`<p class="topic"><b>${H.topic}</b> <span${lang(state.lang)}>${state.title}</span></p>` : ''}</section>`;
}
