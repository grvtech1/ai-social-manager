// Editor 2c: "Preview this section" under his video on the Edit screen. Pure. A visible text button (never behind a
// menu), a status line in simple English, the note when the section may look different from the final video, and the
// section itself in a second video (this app's own files only). The last good section keeps playing while a new one is
// made. No style attribute: CSS classes only (public/v5/css/edit.css).
import { html } from '../../core/html.js';
import { ownFile } from '../../core/own-path.js';
import { STRINGS } from '../../strings/en.js';
import { statusText, notesOf, sectionText } from './window.model.js';

const E = STRINGS.edit;

/** { state } (window.model.js) -> the button, its status line, the notes and the section video. */
export function windowView({ state }) {
  const making = state.phase === 'making';
  const p = state.preview && ownFile(state.preview.url) ? state.preview : null;
  const button = making
    ? html`<button type="button" class="btn sm" id="e-winbtn" disabled aria-busy="true">${E.winButton}</button>`
    : html`<button type="button" class="btn sm" id="e-winbtn">${E.winButton}</button>`;
  const notes = p ? notesOf(p.approximate).map((n) => html`<p class="ewin-note">${n}</p>`) : '';
  const video = p
    ? html`<div class="phone ewin-phone"><video class="screen" id="e-winvideo" src="${p.url}" controls preload="metadata" playsinline></video></div><p class="ewin-at">${sectionText(p)}</p>`
    : '';
  return html`<div class="ewin">${button}<p class="ewin-say${state.phase === 'failed' ? ' bad' : ''}" role="status" aria-live="polite">${statusText(state)}</p>${notes}${video}</div>`;
}
