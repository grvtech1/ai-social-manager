import { html } from '../../core/html.js';
import { fmt } from '../../strings/en.js';
import { REMAKE as T } from '../../strings/en.remake.js';

const button = (action, label, primary = false) => html`<button type="button" class="btn sm${primary ? ' k' : ''}" data-remake="${action}">${label}</button>`;

export function remakeView(s) {
  const { phase, stage } = s;
  if (phase === 'ask') return html`<div class="confirm" role="group" aria-labelledby="rv-question">
    <div id="rv-question"><p>${T.question[stage]}</p>
      ${s.paid ? html`<p>${T.paid}</p>` : ''}
      ${s.auto ? html`<p>${T[s.auto]}</p>` : ''}</div>
    <div class="rv-acts">${button('back', T.back)}${button('confirm', T[stage], true)}</div></div>`;
  const text = T[phase];
  const message = typeof text === 'object' ? text[stage] : text;
  const poll = phase === 'queued' || phase === 'running';
  const retry = ['offline', 'lost', 'unknown', 'cancelError', 'waiting', 'noChange', 'cloud'].includes(phase);
  const reload = ['refused', 'cloud', 'lost', 'noChange'].includes(phase);
  return html`<p class="line" role="status">${s.late ? T.late + ' ' : ''}${message}${poll ? ' ' + T.soon : ''}</p>
    ${typeof s.why === 'string' ? html`<p class="line rv-why">${s.why ? fmt(T.why, { why: s.why }) : T.whyUnclear} <a class="tlink" href="#/settings/operations?field=jobs">${T.jobs}</a></p>` : ''}
    ${!s.locked && !s.render ? html`<p class="line">${s.animated ? T.animated : s.imported ? T.imported : T.recording}</p>` : ''}
    ${!s.locked && !s.qc && s.render ? html`<p class="line">${T.noVideo}</p>` : ''}
    <div class="rv-acts">
      ${!s.locked && s.qc ? button('qc', T.qc) : ''}
      ${!s.locked && s.render ? button('render', T.render) : ''}
      ${s.cancel ? button('cancel', T.cancel) : ''}
      ${retry ? button('refresh', T.refresh) : ''}
      ${reload ? button('reload', T.reload) : ''}
    </div>`;
}

export const remakePanel = () => html`<section class="box" data-remake-panel hidden>
  <h3 class="sh">${T.title}</h3><div data-remake-body tabindex="-1" aria-live="polite"></div></section>`;
