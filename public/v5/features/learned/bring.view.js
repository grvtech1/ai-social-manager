// What the app learned: the form for an export file and the look at what it would add. Pure html.
import { html } from '../../core/html.js';
import { LEARN as L } from '../../strings/en.learned.js';
import { EXAMPLE_LINE } from './bring.table.js';

const T = L.bring;

/** What his own table must hold, shown when he picks that kind. */
const ownHelp = () => html`<div class="learn-slip learn-own" data-own hidden>
  <p>${T.ownNote}</p>
  <dl class="learn-columns">${T.columns.map(([name, what]) => html`<div><dt>${name}</dt><dd>${what}</dd></div>`)}</dl>
  <p>${T.example}</p><p class="learn-example">${EXAMPLE_LINE}</p>
  <button type="button" class="btn" data-act="bring-empty">${T.emptyButton}</button></div>`;

export function bringView(today) {
  return html`<p class="learn-note">${T.note}</p><p class="learn-note">${T.noFacebook}</p>
    <form class="learn-form" data-form="bring" novalidate>
      <label>${T.platform}<select name="platform"><option value="">${T.auto}</option><option value="youtube">${L.platform.youtube}</option><option value="instagram">${L.platform.instagram}</option><option value="table">${T.table}</option></select></label>
      <label data-day>${T.day}<input type="date" name="day" max="${today}"><small>${T.dayNote}</small></label>
      <div class="learn-wide">${ownHelp()}</div>
      <label class="learn-wide learn-drop" data-drop>${T.file} <small>${T.drop}</small><input type="file" name="file" accept=".csv,text/csv"></label>
    </form>
    <div data-look></div>`;
}

export const lookBusy = () => html`<p>${T.reading}</p>`;
export const lookError = (why) => html`<p class="learn-error" role="alert">${why}</p>`;

export function lookView(m) {
  return html`<div class="learn-slip"><h3 tabindex="-1" data-look-head>${T.preview}</h3>
    ${m.lines.map((line) => html`<p>${line}</p>`)}
    ${m.bad?.length ? html`<ul class="learn-lines learn-bad">${m.bad.map((line) => html`<li><p>${line}</p></li>`)}</ul>` : ''}
    ${m.rows.length ? html`<ul class="learn-lines">${m.rows.map((row) => html`<li><p>${row}</p></li>`)}</ul>` : ''}
    <div class="learn-acts">${m.count ? html`<button type="button" class="btn k" data-act="bring-add">${m.add}</button>` : html`<p><b>${T.nothing}</b></p>`}
    <button type="button" class="btn" data-act="bring-cancel">${T.cancel}</button></div></div>`;
}
