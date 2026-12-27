// What the app learned: the ready questions and the answer of the one he pressed. Pure html.
import { html } from '../../core/html.js';
import { LEARN as L } from '../../strings/en.learned.js';

const A = L.ask;

const side = (s) => html`<div class="${s.leads ? 'ask-side leads' : 'ask-side'}"><dt>${s.label}</dt><dd><b>${s.value}</b> <small>${s.videos}</small>${s.seconds ? html`<small class="ask-seconds">${s.seconds}</small>` : ''}</dd></div>`;

const platform = (p) => html`<div class="ask-platform"><h4>${p.name} <small>${p.measure}</small></h4>
  <dl class="ask-sides">${p.sides.map(side)}</dl>
  <p class="ask-sure">${p.sure}</p>
  ${p.without ? html`<p class="learn-note">${p.without}</p>` : ''}</div>`;

const answer = (q) => html`<div class="learn-slip ask-slip"><h3>${q.label}</h3>
  ${q.key === 'length' && q.platforms.length ? html`<p class="learn-note">${A.whyViews}</p>` : ''}
  ${q.platforms.length ? q.platforms.map(platform) : html`<p>${A.noNumbers}</p>`}
  <p class="learn-note">${A.caveat}</p>
  ${q.watching ? html`<p><b>${A.watching}</b></p>
    <button type="button" class="btn" data-act="ask-stop" data-id="${q.id}" data-focus="ask-stop">${A.stop}</button>`
  : html`<button type="button" class="btn" data-act="ask-keep" data-id="${q.key}" data-focus="ask-keep">${A.keep}</button>`}</div>`;

/** `open` is the question he pressed, or null. */
export function askView(questions, open) {
  const chosen = questions.find((q) => q.key === open);
  return html`<h2>${A.heading}</h2>
    ${questions.length ? html`<p class="learn-note">${A.note}</p>
      <div class="ask-list">${questions.map((q) => html`<button type="button" class="btn ask-q" aria-pressed="${q.key === open ? 'true' : 'false'}" data-act="ask" data-id="${q.key}" data-focus="ask-${q.key}">${q.label}${q.watching ? html` <small>${A.watched}</small>` : ''}</button>`)}</div>
      ${chosen ? answer(chosen) : ''}` : html`<p>${A.none}</p>`}`;
}
