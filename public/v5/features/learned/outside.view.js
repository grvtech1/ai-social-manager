// What the app learned: posts made outside the app (follow, type numbers, say which video file, stop following). Pure html.
import { html } from '../../core/html.js';
import { LEARN as L } from '../../strings/en.learned.js';
import { fill } from './age.js';

const T = L.outside;

function addForm(today) {
  return html`<form class="learn-form" data-form="follow" novalidate>
    <label>${T.platform}<select name="platform">${Object.entries(L.platform).map(([value, name]) => html`<option value="${value}">${name}</option>`)}</select></label>
    <label class="learn-wide">${T.url}<input type="url" name="url" autocomplete="off" required></label>
    <label>${T.title}<input type="text" name="title" maxlength="200" autocomplete="off"></label>
    <label>${T.day}<input type="date" name="day" max="${today}" required></label>
    <p class="learn-error learn-wide" role="alert" data-problem></p>
    <div class="learn-wide"><button type="submit" class="btn k">${T.add}</button></div></form>`;
}

const about = (link) => html`<span class="sr">: ${link.title}</span>`;

function videoPick(link, files) {
  if (!files.length) return '';
  return html`<form class="learn-row" data-form="video" data-id="${link.id}">
    <label>${T.video}<select name="file"><option value="">${T.noVideo}</option>${files.map((f) => html`<option value="${f}"${f === link.videoFile ? html` selected` : ''}>${f}</option>`)}</select></label>
    <button type="submit" class="btn">${T.saveVideo}${about(link)}</button></form>`;
}

function typeForm(link) {
  return html`<details class="learn-fold"><summary>${T.type}${about(link)}</summary>
    <p class="learn-note">${T.typeNote}</p>
    <form class="learn-form" data-form="numbers" data-id="${link.id}" novalidate>
      ${link.fields.map((f) => html`<label>${f.label}<input type="number" name="${f.key}" min="0"${f.max ? html` max="${f.max}"` : ''} step="any" inputmode="decimal"></label>`)}
      <div class="learn-wide"><button type="submit" class="btn">${T.save}</button></div></form></details>`;
}

function entry(link, files) {
  return html`<li class="learn-entry" data-link="${link.id}">
    <h3>${link.title}</h3>
    <p class="learn-note">${link.platform}. ${link.posted ? fill(T.posted, { day: link.posted }) : T.noDay}</p>
    ${link.url ? html`<a class="tlink" href="${link.url}" target="_blank" rel="noopener noreferrer">${T.open}${about(link)}</a>` : ''}
    ${link.numbers.length ? html`<ul class="learn-lines">${link.numbers.map((n) => html`<li><p>${fill(T.number, n)}</p></li>`)}</ul>` : html`<p>${T.noNumbers}</p>`}
    ${link.unavailable.map((reason) => html`<p class="learn-note">${fill(T.unavailable, { why: reason })}</p>`)}
    ${videoPick(link, files)}
    ${link.fields.length ? typeForm(link) : ''}
    <button type="button" class="btn" data-act="stop-ask" data-id="${link.id}">${T.stop}${about(link)}</button>
    <div class="confirm learn-confirm" role="group" aria-label="${T.stopAsk}" hidden>
      <p><b>${T.stopAsk}</b></p>
      <div class="learn-acts"><button type="button" class="btn" data-act="stop-no" data-id="${link.id}">${T.stopNo}</button>
      <button type="button" class="btn k" data-act="stop-yes" data-id="${link.id}">${T.stopYes}</button></div></div></li>`;
}

export function outsideView({ links, files, sources }, today) {
  const count = links.length === 1 ? T.countOne : fill(T.count, { n: links.length });
  return html`<h2>${T.heading}</h2><p class="learn-note">${T.note}</p>
    <p class="learn-note">${sources.length ? fill(T.sources, { list: sources.join(', ') }) : T.noSources}</p>
    ${links.length ? html`<p><b>${count}</b></p>
      <button type="button" class="btn" data-act="fetch">${T.fetch}</button><p class="learn-note">${T.fetchNote}</p>
      <ul>${links.map((link) => entry(link, files))}</ul>
      <details class="learn-fold" data-add><summary>${T.add}</summary>${addForm(today)}</details>`
    : html`<p>${T.none}</p>${addForm(today)}`}`;
}
