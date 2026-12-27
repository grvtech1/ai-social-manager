import { html } from '../../core/html.js';
import { fmt } from '../../strings/en.js';
import { REMAKE } from '../../strings/en.remake.js';
import { SOURCES as T } from '../../strings/en.sources.js';

const pageLink = (s) => (s.url ? html`<a class="tlink" href="${s.url}" target="_blank" rel="noopener noreferrer">${s.title}</a>` : html`<b>${s.title}</b>`);
const button = (act, label, { id, primary = false } = {}) => html`<button type="button" class="btn sm${primary ? ' k' : ''}" data-source-act="${act}"${id ? html` data-source="${id}"` : ''}>${label}</button>`;

const question = (s) => html`<div class="confirm" role="group" aria-labelledby="rv-source-question">
  <div id="rv-source-question"><p>${T.question}</p>${s.auto ? html`<p>${REMAKE[s.auto]}</p>` : ''}${s.followed ? '' : html`<p>${T.holds}</p>`}</div>
  <div class="rv-acts">${button('back', T.back)}${button('confirm', T.confirm, { primary: true })}</div></div>`;

/** The pages that hold the video back: read it, then say it still holds. Nothing when there are none. */
export function sourcesView(s) {
  const { check, gone } = s.flagged;
  const open = s.phase === 'idle'; // one question or answer at a time: the other buttons are away
  const say = s.phase === 'idle' ? s.say || (s.done ? T.done : '') : T[s.phase];
  const after = s.done && !s.followed && say === T.done ? html` ${T.holds} <a class="tlink" href="#/post/${encodeURIComponent(s.contentId)}">${T.post}</a>` : '';
  const line = say ? html`<p class="line" role="status">${say}${after}</p>` : '';
  const reload = ['unread', 'unknown', 'refused'].includes(s.phase) ? html`<div class="rv-acts">${button('reload', T.reload)}</div>` : '';
  if (!check.length && !gone.length) return html`${line}`;
  const flagged = check.map((c) => html`<li>${pageLink(c)}${c.note ? html`<span>${fmt(T.note, { note: c.note })}</span>` : ''}
    ${s.phase === 'ask' && s.id === c.id ? question(s) : open ? html`<div class="rv-acts">${button('ask', T.confirm, { id: c.id })}</div>` : ''}</li>`);
  const lost = gone.map((g) => html`<li>${pageLink(g)}<span>${T.gone}</span><div class="rv-acts"><a class="btn sm" href="#/script/${encodeURIComponent(s.contentId)}">${T.script}</a></div></li>`);
  return html`${check.length ? html`<p class="line">${T.body}</p>` : ''}<ul class="rv-list rv-sources">${flagged}${lost}</ul>${line}${reload}`;
}

// The closed line answers already: how many pages, and the worst thing the last check of them found.
const WORST = Object.freeze(['retracted', 'changed', 'disputed', 'none', 'unchecked']);
function summaryOf(sources) {
  const state = WORST.find((key) => sources.some((s) => s.state === key)) ?? 'active';
  const k = sources.filter((s) => s.state === state).length;
  // "1, 1 with no copy kept" reads as a mistake: when it is all of them, the number is said once
  return fmt(k === sources.length ? T.sumAll[state] : T.sum[state], { n: sources.length, k });
}

/** The whole box: what needs him (filled by sources.panel.js), then every source with its link. */
export function sourcesPanel(sources) {
  const rest = sources.filter((s) => !s.flagged);
  return sources.length ? html`<details class="box rv-fold rv-src"${rest.length < sources.length ? html` open` : ''}><summary><b>${T.title}</b> <span>${summaryOf(sources)}</span></summary>
  <div data-sources-body tabindex="-1" aria-live="polite"></div>
  ${rest.length ? html`<ul class="rv-list rv-sources">${rest.map((s) => html`<li>${pageLink(s)}<span>${s.word}</span></li>`)}</ul>` : ''}</details>` : '';
}
