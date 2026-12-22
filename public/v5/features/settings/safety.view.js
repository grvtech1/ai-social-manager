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

/**
 * The stop card. `ops` is null while the state is not known: it is then only ever a Stop (no chip, no claim of what the state is, never a release).
 */
function stopCard(ops, { phone, busy, confirm }) {
  const known = Boolean(ops);
  const plan = stopPlan({ stopped: known ? ops.stopped : false, phone });
  const asked = Boolean(confirm) && (known || confirm.kind === 'stop');
  const locked = !plan.allowed || busy !== null || asked; // question open: off, yet still there for a second press
  const described = ['saf-stop-scope', plan.allowed ? '' : 'saf-stop-why'].filter(Boolean).join(' ');
  const why = plan.allowed ? '' : html`<span class="set-hint" id="saf-stop-why">${plan.reason}</span>`;
  const sure = asked ? confirmView(stopPlan({ stopped: confirm.kind === 'release', phone })) : '';
  const chip = known ? html`<p class="saf-chip-row"><span class="chip ${ops.stopped ? 'warn' : 'ok'}">${ops.stopped ? S.estop.on : S.estop.off}</span></p>` : '';
  const scope = known ? (ops.stopped ? S.estop.scopeOn : S.estop.scopeOff) : `${S.estop.scopeUnknown} ${S.estop.scopeOff}`;
  return html`<section class="set-card" aria-labelledby="saf-stop-h"><h3 id="saf-stop-h">${S.estop.title}</h3>${chip}<p class="set-hint" id="saf-stop-scope">${scope}</p><div class="saf-act"><button type="button" class="btn${plan.danger ? ' k' : ''}" data-saf="stop" aria-describedby="${described}"${flag('aria-disabled="true"', locked)}${flag('aria-busy="true"', busy === 'stop')}>${plan.label}</button>${why}</div>${sure}</section>`;
}

function pauseRow(key, ops, { phone, busy }) {
  const plan = pausePlan({ key, paused: ops.paused[key], phone });
  const running = !ops.paused[key];
  const locked = !plan.allowed || busy !== null;
  const described = [`saf-${key}-h`, plan.allowed ? '' : `saf-${key}-why`].filter(Boolean).join(' ');
  const why = plan.allowed ? '' : html`<span class="set-hint" id="saf-${key}-why">${plan.reason}</span>`;
  return html`<li class="set-sw"><div class="set-sw-text"><span class="set-label" id="saf-${key}-l">${S.pauses.names[key]}</span><span class="set-hint" id="saf-${key}-h">${S.pauses.scope[key]}</span>${why}</div><button type="button" class="tg${running ? ' on' : ''}" role="switch" id="saf-${key}" data-saf="pause" data-key="${key}" aria-checked="${running ? 'true' : 'false'}" aria-labelledby="saf-${key}-l" aria-describedby="${described}"${flag('aria-disabled="true"', locked)}${flag('aria-busy="true"', busy === key)}><span class="trk" aria-hidden="true"></span><span class="tg-w">${running ? W.on : W.off}</span></button></li>`;
}

const retryButton = html`<button type="button" class="btn sm" data-saf="retry">${S.retry}</button>`;
const reloadButton = html`<button type="button" class="btn sm" data-saf="reload">${S.reload}</button>`;

/** The line under the summary: what happened. An error is an alert; Try again only where trying again can help, Reload page for a page that is out of date. */
const messageView = (m) => (m ? html`<p class="saf-msg" id="saf-msg" role="${m.tone === 'error' ? 'alert' : 'status'}" data-tone="${m.tone}">${m.text}${m.retry ? html` ${retryButton}` : m.reload ? html` ${reloadButton}` : ''}</p>` : '');

/**
 * The panel body from the controller's state: { phase, ops, busy, confirm, message }. `phone` = this page may not release or resume.
 * While the state is unknown (being read, or unreadable) only the stop is offered, with Try again (or Reload page for a stale page) when it failed:
 * no pause switch, no Release, no claim about what the state is.
 */
export function safetyView(state, { phone = false } = {}) {
  if (state.phase !== 'ready' || !state.ops) {
    const ctx = { phone, busy: state.busy ?? null, confirm: state.confirm ?? null };
    const head = state.phase === 'failed'
      ? html`<div class="saf-state" role="alert"><span>${state.message?.text ?? S.readFailed}</span>${state.message?.reload ? reloadButton : retryButton}</div>`
      : html`<p class="saf-state" role="status">${S.loading}</p>`;
    return html`${head}${stopCard(null, ctx)}`;
  }
  const { ops } = state;
  const ctx = { phone, busy: state.busy ?? null, confirm: state.confirm ?? null };
  const rows = PAUSE_KEYS.map((key) => pauseRow(key, ops, ctx));
  const note = phone ? html`<p class="set-note" data-tone="info">${S.phoneLine}</p>` : '';
  return html`${note}<p class="saf-sum" id="saf-sum" tabindex="-1">${summaryOf(ops)}</p>${messageView(state.message)}${stopCard(ops, ctx)}<section class="set-card" aria-labelledby="saf-pause-h"><h3 id="saf-pause-h">${S.pauses.title}</h3><p class="set-hint">${S.pauses.sub}</p><ul class="saf-list">${rows}</ul></section><section class="set-card" aria-labelledby="saf-bg-h"><h3 id="saf-bg-h">${S.worker.title}</h3><p>${workerLine(ops)}</p></section>`;
}
