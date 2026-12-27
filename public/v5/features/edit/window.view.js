// Editor 2c: "Preview this section" under his video on the Edit screen. Pure. windowShell is drawn once with the column:
// a visible text button (never behind a menu), one lasting status line (role=status, so each new sentence in it is
// read out) and an empty slot for the section. windowParts says what changes: the button busy or not (aria-disabled, so
// it keeps the focus), the status words, and the section (notes and a second video, this app's own files only) with a
// key, so the screen redraws the video only when the section itself changes. No style attribute: CSS classes only
// (public/v5/css/edit.css).
import { html } from '../../core/html.js';
import { ownFile } from '../../core/own-path.js';
import { STRINGS } from '../../strings/en.js';
import { OVER } from '../../strings/en.over.js';
import { statusText, notesOf, sectionText } from './window.model.js';

const E = STRINGS.edit;

/** The block under the video, drawn once (the screen then changes only its parts). */
export function windowShell() {
  return html`<div class="ewin" id="e-win"><button type="button" class="btn sm" id="e-touched" hidden>${OVER.playChanged}</button><button type="button" class="btn sm" id="e-winbtn">${E.winButton}</button><p class="ewin-say" id="e-winsay" role="status" aria-live="polite">${E.winIdle}</p><div class="ewin-section" id="e-winsection"></div></div>`;
}

/** state (window.model.js) -> { busy, say, bad, key, section }: key '' and no section when there is none to show. */
export function windowParts(state) {
  const p = state.preview && ownFile(state.preview.url) ? state.preview : null;
  const section = p
    ? html`${notesOf(p.approximate).map((n) => html`<p class="ewin-note">${n}</p>`)}<div class="phone ewin-phone"><video class="screen" id="e-winvideo" src="${p.url}" controls preload="metadata" playsinline></video></div><p class="ewin-at">${sectionText(p)}</p>`
    : '';
  return { busy: state.phase === 'making', say: statusText(state), bad: state.phase === 'failed', key: p ? String(p.key ?? p.url) : '', section };
}
