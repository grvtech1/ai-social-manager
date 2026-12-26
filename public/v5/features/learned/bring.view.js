// What the app learned: the form for an export file and the look at what it would add. Pure html.
import { html } from '../../core/html.js';
import { LEARN as L } from '../../strings/en.learned.js';

const T = L.bring;

export function bringView(today) {
  return html`<h2>${T.heading}</h2><p class="learn-note">${T.note}</p><p class="learn-note">${T.noFacebook}</p>
    <form class="learn-form" data-form="bring" novalidate>
      <label class="learn-wide learn-drop" data-drop>${T.file} <small>${T.drop}</small><input type="file" name="file" accept=".csv,text/csv"></label>
      <label>${T.platform}<select name="platform"><option value="">${T.auto}</option><option value="youtube">${L.platform.youtube}</option><option value="instagram">${L.platform.instagram}</option></select></label>
      <label>${T.day}<input type="date" name="day" max="${today}"><small>${T.dayNote}</small></label>
    </form>
    <div data-look></div>`;
}

export const lookBusy = () => html`<p>${T.reading}</p>`;
export const lookError = (why) => html`<p class="learn-error" role="alert">${why}</p>`;

export function lookView(m) {
  return html`<div class="learn-slip"><h3 tabindex="-1" data-look-head>${T.preview}</h3>
    ${m.lines.map((line) => html`<p>${line}</p>`)}
    ${m.rows.length ? html`<ul class="learn-lines">${m.rows.map((row) => html`<li><p>${row}</p></li>`)}</ul>` : ''}
    <div class="learn-acts">${m.count ? html`<button type="button" class="btn k" data-act="bring-add">${m.add}</button>` : html`<p><b>${T.nothing}</b></p>`}
    <button type="button" class="btn" data-act="bring-cancel">${T.cancel}</button></div></div>`;
}
