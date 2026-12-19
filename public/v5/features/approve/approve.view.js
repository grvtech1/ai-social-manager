// App v5 W3.2 S7: the Approve box's markup. Pure: model in, markup out (core/html.js escapes every value). No style attributes.
// No box is ticked unless the model says he ticked it. Approve is a real button, disabled with its reason beside it.
import { html } from '../../core/html.js';
import { STRINGS, fmt } from '../../strings/en.js';

const A = STRINGS.approve;
const on = (yes, word) => (yes ? html` ${word}` : '');

const tick = (attr, value, checked, busy, text) =>
  html`<label class="ap-box"><input type="checkbox" ${attr}${value === null ? '' : html`="${value}"`}${on(checked, 'checked')}${on(busy, 'disabled')}><span>${text}</span></label>`;

function boxesView(m, busy) {
  if (!m.boxes.length) return '';
  return html`<fieldset class="ap-group"><legend>${A.boxesTitle}</legend>${m.boxes.map((b) => tick('data-box', b.id, b.checked, busy, fmt(A.box, { name: b.name })))}</fieldset>`;
}

function screensView(m, busy) {
  if (!m.screens.length) return '';
  const text = (s) => (s.times ? fmt(A.screenBox, { name: s.name, times: s.times }) : fmt(A.screenBoxAnyTime, { name: s.name }));
  // The picture and the play buttons sit with each box; playing a moment changes nothing, so they stay on while approving.
  const shot = (s) => (s.picture ? html`<img class="ap-shot" src="${s.picture}" alt="${fmt(A.picture, { name: s.name })}" loading="lazy">` : '');
  const plays = (s) => (s.moments.length ? html`<p class="ap-at">${s.moments.map((x) => html`<button type="button" class="btn ap-seek" data-seek="${x.t}">${fmt(A.seek, { time: x.label })}</button>`)}</p>` : '');
  // A group named after the screen, so a screen reader tells two "Play from 0:12" buttons apart.
  const one = (s) => html`<div class="ap-screen" role="group" aria-label="${s.name}">${shot(s)}${tick('data-screen', s.key, s.checked, busy, text(s))}${plays(s)}</div>`;
  return html`<fieldset class="ap-group"><legend>${A.screensTitle}</legend><p class="line">${A.screensLook}</p>${m.screens.map(one)}</fieldset>`;
}

function tasteView(m, busy) {
  if (!m.taste) return '';
  const title = fmt(m.taste.count === 1 ? A.tasteTitle.one : A.tasteTitle.many, { n: m.taste.count });
  return html`<fieldset class="ap-group"><legend>${title}</legend>${tick('data-accept', null, m.taste.ticked, busy, A.tasteBox)}</fieldset>`;
}

function goButton(m, busy) {
  const label = busy ? A.busy : m.versionNo ? fmt(A.button, { n: m.versionNo }) : A.buttonNoNo;
  // While approving the button keeps the focus (aria-disabled, not disabled); the slot ignores presses then.
  if (busy) return html`<button type="button" class="btn k ap-go" data-go aria-disabled="true" aria-busy="true">${label}</button>`;
  return html`<button type="button" class="btn k ap-go" data-go${on(!m.enabled, 'disabled')}${m.enabled ? '' : html` aria-describedby="ap-why"`}>${label}</button>`;
}

/** The Approve box, or nothing when the video is not in review. opts = { busy, say }. */
export function approveView(m, { busy = false, say = '' } = {}) {
  if (!m) return html``;
  return html`<section class="box ap" aria-labelledby="ap-h"><h3 class="sh" id="ap-h">${A.title}</h3><p class="line">${A.intro}</p>
${boxesView(m, busy)}${screensView(m, busy)}${tasteView(m, busy)}<p class="ap-why" id="ap-why">${m.reason}</p>${goButton(m, busy)}${say ? html`<p class="say bad ap-say" role="alert">${say}</p>` : ''}</section>`;
}
