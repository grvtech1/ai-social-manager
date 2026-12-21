// App v5 (UI3 Settings slice B1): the Safety panel as markup. Pure: state in, markup out (core/html.js escapes every value). The state of the app
// is written first, then each control with its exact scope in one sentence. A phone sees Release and Resume as unavailable, with the reason next
// to them (aria-disabled, so the control can still be reached and its reason heard). Nothing here carries a style attribute (the CSP blocks it).
import { html, raw } from '../../core/html.js';
import { safety as S } from '../../strings/en.safety.js';
import { settings as W } from '../../strings/en.settings.js';
import { PAUSE_KEYS, stopPlan, pausePlan, workerLine, summaryOf } from './safety.model.js';

const flag = (name, on) => (on ? raw(` ${name}`) : '');

/** The confirm: Cancel is first (the page starts focus there), then the one button that does it. */
const confirmView = (plan) => html`<div class="confirm saf-confirm" role="alertdialog" aria-labelledby="saf-cf-t" aria-describedby="saf-cf-d" data-saf-confirm="${plan.kind}"><b id="saf-cf-t">${plan.title}</b><span id="saf-cf-d">${plan.body}</span><div class="acts"><button type="button" class="btn sm" data-saf="cancel">${plan.cancelLabel}</button><button type="button" class="btn sm k" data-saf="confirm">${plan.confirmLabel}</button></div></div>`;

function stopCard(ops, { phone, busy, confirm }) {
  const plan = stopPlan({ stopped: ops.stopped, phone });
  const locked = !plan.allowed || busy !== null;
  const described = ['saf-stop-scope', plan.allowed ? '' : 'saf-stop-why'].filter(Boolean).join(' ');
  const why = plan.allowed ? '' : html`<span class="set-hint" id="saf-stop-why">${plan.reason}</span>`;
  const sure = confirm ? confirmView(stopPlan({ stopped: confirm.kind === 'release', phone })) : '';
  return html`<section class="set-card" aria-labelledby="saf-stop-h"><h3 id="saf-stop-h">${S.estop.title}</h3><p class="saf-chip-row"><span class="chip ${ops.stopped ? 'warn' : 'ok'}">${ops.stopped ? S.estop.on : S.estop.off}</span></p><p class="set-hint" id="saf-stop-scope">${ops.stopped ? S.estop.scopeOn : S.estop.scopeOff}</p><div class="saf-act"><button type="button" class="btn${plan.danger ? ' k' : ''}" data-saf="stop" aria-describedby="${described}"${flag('aria-disabled="true"', locked)}${flag('aria-busy="true"', busy === 'stop')}>${plan.label}</button>${why}</div>${sure}</section>`;
}

function pauseRow(key, ops, { phone, busy }) {
  const plan = pausePlan({ key, paused: ops.paused[key], phone });
  const running = !ops.paused[key];
  const locked = !plan.allowed || busy !== null;
  const described = [`saf-${key}-h`, plan.allowed ? '' : `saf-${key}-why`].filter(Boolean).join(' ');
  const why = plan.allowed ? '' : html`<span class="set-hint" id="saf-${key}-why">${plan.reason}</span>`;
  return html`<li class="set-sw"><div class="set-sw-text"><span class="set-label" id="saf-${key}-l">${S.pauses.names[key]}</span><span class="set-hint" id="saf-${key}-h">${S.pauses.scope[key]}</span>${why}</div><button type="button" class="tg${running ? ' on' : ''}" role="switch" id="saf-${key}" data-saf="pause" data-key="${key}" aria-checked="${running ? 'true' : 'false'}" aria-labelledby="saf-${key}-l" aria-describedby="${described}"${flag('aria-disabled="true"', locked)}${flag('aria-busy="true"', busy === key)}><span class="trk" aria-hidden="true"></span><span class="tg-w">${running ? W.on : W.off}</span></button></li>`;
}

/** The line under the summary: what happened. An error is an alert; Try again only where trying again can help. */
const messageView = (m) => (m ? html`<p class="saf-msg" id="saf-msg" role="${m.tone === 'error' ? 'alert' : 'status'}" data-tone="${m.tone}">${m.text}${m.retry ? html` <button type="button" class="btn sm" data-saf="retry">${S.retry}</button>` : ''}</p>` : '');

/**
 * The panel body from the controller's state: { phase, ops, busy, confirm, message }. `phone` = this page may not release or resume.
 * Reading and failed states have no control at all: while the state is unknown there is nothing to press.
 */
export function safetyView(state, { phone = false } = {}) {
  if (state.phase !== 'ready' || !state.ops) {
    if (state.phase === 'failed') return html`<div class="saf-state" role="alert"><span>${state.message?.text ?? S.readFailed}</span><button type="button" class="btn sm" data-saf="retry">${S.retry}</button></div>`;
    return html`<p class="saf-state" role="status">${S.loading}</p>`;
  }
  const { ops } = state;
  const ctx = { phone, busy: state.busy ?? null, confirm: state.confirm ?? null };
  const rows = PAUSE_KEYS.map((key) => pauseRow(key, ops, ctx));
  const note = phone ? html`<p class="set-note" data-tone="info">${S.phoneLine}</p>` : '';
  return html`${note}<p class="saf-sum" id="saf-sum" tabindex="-1">${summaryOf(ops)}</p>${messageView(state.message)}${stopCard(ops, ctx)}<section class="set-card" aria-labelledby="saf-pause-h"><h3 id="saf-pause-h">${S.pauses.title}</h3><p class="set-hint">${S.pauses.sub}</p><ul class="saf-list">${rows}</ul></section><section class="set-card" aria-labelledby="saf-bg-h"><h3 id="saf-bg-h">${S.worker.title}</h3><p>${workerLine(ops)}</p></section>`;
}
