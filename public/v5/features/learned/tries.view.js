// What the app learned: "What is being tried", one notebook entry per comparison. Pure html.
import { html } from '../../core/html.js';
import { LEARN as L } from '../../strings/en.learned.js';
import { stamp } from './why.view.js';

const T = L.tries;

function entry(t) {
  return html`<div class="learn-entry">
    <div class="learn-head"><h3>${t.question}</h3>${stamp(t.stamp)}</div>
    <p class="learn-note">${t.measure}</p>
    ${t.empty ? html`<p>${t.empty}</p>` : t.platforms.map((p) => html`<p>${p.counted} ${p.state ? html`<b>${p.state}</b>` : ''}${p.pairs ? html` <small>${p.pairs}</small>` : ''}</p>`)}
    ${t.doubt ? html`<p>${t.doubt}</p>` : ''}
    ${t.next ? html`<p class="learn-note">${t.next}</p>` : ''}
    ${t.stopped ? html`<p class="learn-note">${t.own ? T.ownStopped : T.stopped}</p>
      <button type="button" class="btn" data-act="try-start" data-id="${t.id}" data-focus="try-${t.id}">${T.start}</button>`
    : html`<button type="button" class="btn" data-act="try-stop" data-id="${t.id}" data-focus="try-${t.id}">${t.own ? T.ownStop : T.stop}</button>`}</div>`;
}

export function triesView(tries) {
  return html`<p class="learn-note">${T.note}</p>
    ${tries.length ? tries.map(entry) : html`<p>${T.none}</p>`}`;
}
