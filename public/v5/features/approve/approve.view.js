// App v5 W3.2 S7: the Approve box's markup. Pure: model in, markup out (core/html.js escapes every value). No style attributes.
// No box is ticked unless the model says he ticked it. Approve is a real button, disabled with its reason beside it.
import { html } from '../../core/html.js';
import { STRINGS, fmt } from '../../strings/en.js';
import { decide } from '../../strings/en.decide.js';
import { EDIT_WAITS as W } from '../../strings/en.edit-waits.js';
import { waitsLink } from '../review/waits.view.js';
import { MINUTES } from '../../strings/en.results-draw.js';
import { playsView } from '../review/jump.view.js';

const A = STRINGS.approve;
const on = (yes, word) => (yes ? html` ${word}` : '');

const tick = (attr, value, checked, busy, text) =>
  html`<label class="ap-box"><input type="checkbox" ${attr}${value === null ? '' : html`="${value}"`}${on(checked, 'checked')}${on(busy, 'disabled')}><span>${text}</span></label>`;

function boxesView(m, busy) {
  if (!m.boxes.length) return '';
  const box = (b) => tick('data-box', b.id, b.checked, busy, b.why ? html`${fmt(A.box, { name: b.name })}<small class="rv-reason">${b.why}</small>` : fmt(A.box, { name: b.name }));
  // The play button stands beside the label, not in it: a press on it must not tick the box.
  return html`<fieldset class="ap-group"><legend>${A.boxesTitle}</legend>${m.boxes.map((b) => (b.plays.length ? html`<div class="ap-played">${box(b)}${playsView(b)}</div>` : box(b)))}</fieldset>`;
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

/** One box that may stay empty. Results shows his time from it. */
const minutesView = (minutes, busy) => html`<div class="ap-min"><label for="ap-min">${MINUTES.label}</label><input id="ap-min" type="text" inputmode="numeric" autocomplete="off" maxlength="6" data-minutes value="${minutes}" aria-describedby="ap-min-note"${on(busy, 'readonly')}><small id="ap-min-note">${MINUTES.note}</small></div>`;

/** The question before the OK is sent (the Post screen): the button that goes back comes first and gets the focus. */
function question(m, busy) {
  const Q = decide.approve;
  const n = m.versionNo;
  const wait = busy ? html` aria-disabled="true"` : '';
  return html`<section class="confirm ap-ask" role="group" aria-labelledby="ap-q"><b id="ap-q">${n ? fmt(Q.title, { n }) : Q.titleNoNo}</b><span>${Q.say}</span><div class="acts"><button type="button" class="btn sm pa-btn" data-ask${wait}>${Q.keep}</button><button type="button" class="btn sm k pa-btn" data-yes${wait}${busy ? html` aria-busy="true"` : ''}>${busy ? A.busy : n ? fmt(Q.confirm, { n }) : Q.confirmNoNo}</button></div></section>`;
}

/** The question when a change of his waits in Edit. makes: this page can make it again itself (Check); else the way leads to Edit (Post). */
function waitsQuestion({ id, sound, makes, busy }) {
  const wait = busy ? html` aria-disabled="true"` : '';
  const other = makes ? html`<button type="button" class="btn k pa-btn" data-again${wait}>${W.first}</button>` : waitsLink(id, sound, 'btn k');
  return html`<section class="confirm ap-ask" role="group" aria-labelledby="ap-q" tabindex="-1" data-q><b id="ap-q">${sound ? W.askSound : W.ask}</b><div class="acts">${other}<button type="button" class="btn pa-btn" data-yes${wait}${busy ? html` aria-busy="true"` : ''}>${busy ? A.busy : W.asIs}</button></div></section>`;
}

function goButton(m, busy, asking) {
  const label = busy && !asking ? A.busy : m.versionNo ? fmt(A.button, { n: m.versionNo }) : A.buttonNoNo;
  // With the question open, and while approving, it is aria-disabled, not disabled: it keeps the focus and a press still reaches the slot,
  // which sends a second press to the keep button (and ignores every press while approving).
  if (asking) return html`<button type="button" class="btn k ap-go" data-go aria-disabled="true">${label}</button>`;
  if (busy) return html`<button type="button" class="btn k ap-go" data-go aria-disabled="true" aria-busy="true">${label}</button>`;
  // While it cannot be pressed it is not shown: the sentence in its place (#ap-why) says what is still missing.
  // With a change that waits in Edit the black button is "Make it again" (waits.view.js).
  return html`<button type="button" class="btn${m.waits ? '' : ' k'} ap-go" data-go${on(!m.enabled, 'disabled hidden')}${m.enabled ? '' : html` aria-describedby="ap-why"`}>${label}</button>`;
}

/** The Approve box, or nothing when the video is not in review. opts = { busy, say, asking, minutes }, id and makes for the question about a change in Edit. */
export function approveView(m, { busy = false, say = '', asking = false, minutes = '', id = '', makes = false } = {}) {
  if (!m) return html``;
  return html`<section class="box ap" aria-labelledby="ap-h"><h3 class="sh" id="ap-h">${A.title}</h3>${m.clean ? html`<p class="ap-clean">${A.clean}</p>` : ''}<p class="line">${A.intro}</p>
${boxesView(m, busy)}${screensView(m, busy)}${tasteView(m, busy)}${minutesView(minutes, busy)}<p class="ap-why" id="ap-why">${m.reason}</p>${goButton(m, busy, asking)}${!asking ? '' : m.waits ? waitsQuestion({ id, sound: m.soundWaits, makes, busy }) : question(m, busy)}${say ? html`<p class="say bad ap-say" role="alert">${say}</p>` : ''}</section>`;
}
