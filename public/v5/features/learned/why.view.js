// What the app learned: the answer for the next video (with its prints), where people leave, and who speaks. Pure html.
import { html } from '../../core/html.js';
import { LEARN as L } from '../../strings/en.learned.js';
import { fill } from './age.js';
import { PRINTS } from './why.model.js';

const T = L.lead;

export const stamp = (kind) => html`<span class="learn-stamp ${kind}">${L.stamp[kind]}</span>`;

const numbers = (item) => html`${item.lines.map((line) => html`<p><b>${line.platform}:</b> ${line.facts.join(', ')}</p>`)}
  ${item.lines.length ? '' : html`<p>${L.video.none}</p>`}
  ${item.age ? html`<small>${fill(L.video.read, { age: item.age })}</small>` : ''}`;

/** A pinned print: the video's cover, or its title written on the paper when it has none. */
const print = (item) => html`<li class="learn-print">
  <span class="learn-pic">${item.cover ? html`<img src="${item.cover}" alt="" loading="lazy" decoding="async">` : ''}</span>
  <h3>${item.title}</h3>${numbers(item)}</li>`;

/** One row of prints (`shown`, as many as the window holds); the rest wait in the fold under it. */
function prints(items, shown) {
  if (!items.length) return '';
  const rest = items.slice(shown);
  return html`<ul class="learn-prints" aria-label="${T.prints}">${items.slice(0, shown).map(print)}</ul>
    ${rest.length ? html`<details class="learn-fold"><summary data-focus="lead-more">${fill(T.more, { n: rest.length })}</summary>
      <ul class="learn-lines">${rest.map(videoLine)}</ul></details>` : ''}`;
}

const videoLine = (item) => html`<li><h4>${item.title}</h4>${numbers(item)}</li>`;

export function leadView({ lead }, shown = 5) {
  return html`<h2 class="sr">${T.heading}</h2>
    <p class="learn-kicker" aria-hidden="true">${T.heading}</p>
    <p class="learn-say">${lead.sentence}</p>
    ${lead.next ? html`<p class="learn-next">${lead.next}</p>` : html`<p class="learn-next">${T.watching}</p>`}
    ${lead.enough ? '' : html`${stamp('early')}
      ${lead.viewsOnly ? html`<p class="learn-basis">${fill(T.viewsOnly, { n: lead.viewsOnly })}</p>` : ''}
      ${lead.noNumbers ? html`<p class="learn-basis">${fill(T.noNumbers, { n: lead.noNumbers })}</p>` : ''}`}
    ${lead.basis ? html`<p class="learn-basis">${lead.basis}</p>` : ''}
    <div class="learn-acts">${lead.enough
    ? html`<a class="btn y" href="#/home">${T.write}</a>`
    : html`<button type="button" class="btn y" data-act="go-bring">${T.bring}</button>`}</div>
    ${prints(lead.items, shown)}`;
}

const groupCount = (n) => (n === 1 ? L.why.countOne : fill(L.why.count, { n }));

/** The other groups, biggest first. The lead's own videos are not listed twice. */
export function whyView({ lead, groups, min }) {
  const body = !groups.length ? html`<p>${fill(L.why.none, { min })}</p>` : html`<p class="learn-note">${L.why.note}</p>
    ${groups.map((group) => html`<div class="learn-entry">
      <h3>${L.why.group[group.key]} <small>${groupCount(group.items.length)}</small></h3>
      ${group.key === lead.key ? html`<p class="learn-note">${L.why.above}</p>`
    : html`<ul class="learn-lines">${group.items.slice(0, PRINTS).map(videoLine)}</ul>
        ${group.items.length > PRINTS ? html`<details class="learn-fold"><summary data-focus="why-more-${group.key}">${fill(T.more, { n: group.items.length - PRINTS })}</summary>
          <ul class="learn-lines">${group.items.slice(PRINTS).map(videoLine)}</ul></details>` : ''}`}</div>`)}`;
  return body;
}

export function speakView({ columns, ages, min }) {
  if (!columns.some((c) => c.videos)) return html`<p>${L.speak.nothing}</p>`;
  const row = (label, value) => html`<div><dt>${label}</dt><dd>${value}</dd></div>`;
  const cell = (label, c) => row(label, html`${c.text}${c.from ? html`<small>${c.from}</small>` : ''}`);
  return html`<p class="learn-note">${fill(L.speak.note, { min })}</p>
    <ul class="learn-speak">${columns.map((c) => html`<li><h3>${c.label}</h3>${c.early ? stamp('early') : ''}
      <dl>${row(L.speak.videos, c.videos)}${c.videos ? html`${cell(L.speak.skip, c.skip)}${cell(L.speak.watched, c.watched)}${cell(L.speak.yt, c.yt)}${cell(L.speak.ig, c.ig)}` : ''}</dl></li>`)}</ul>
    ${ages ? html`<p class="learn-basis">${ages}</p>` : ''}`;
}
