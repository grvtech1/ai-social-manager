// "You changed something in Edit after this video was made", beside the video on Check. Pure: state in, markup out (core/html.js escapes every value).
import { html } from '../../core/html.js';
import { EDIT_WAITS as W } from '../../strings/en.edit-waits.js';

/** What the app does by itself after it is made (it may post): asked first. The button that goes back stands first and gets the focus;
 * the box is one the press guard knows, so the second press of a double press never answers it. */
const askView = (asks) => html`<div class="confirm" role="group" aria-labelledby="rw-h">${asks.map((text) => html`<p class="rw-line">${text}</p>`)}<div class="acts"><button type="button" class="btn" data-waits="no">${W.back}</button><button type="button" class="btn k" data-waits="yes">${W.again}</button></div></div>`;

/** Where he changed it: the Edit screen, or "Captions and sound" for a video that is not from a recording. Also for the Approve box. */
export const waitsLink = (id, sound, cls) => html`<a class="${cls}" href="${sound ? '#/captions/' : '#/edit/'}${encodeURIComponent(id)}${sound ? '?from=check' : ''}">${sound ? W.sound : W.edit}</a>`;

/** { id, sound, approved, asks, busy, error }. approved: he gave his OK already, so only Edit can put the change in (it asks about the OK). */
export function waitsView({ id, sound = false, approved = false, asks = null, busy = false, error = '' }) {
  const go = html`<button type="button" class="btn k" data-waits="go"${busy ? html` aria-disabled="true" aria-busy="true"` : ''}>${busy ? W.busy : W.again}</button>`;
  return html`<section class="box rw" aria-labelledby="rw-h"><h3 class="sh" id="rw-h" tabindex="-1">${sound ? W.titleSound : W.title}</h3>${asks ? askView(asks) : html`<p class="rw-line">${approved ? W.approved : W.line}</p><div class="acts">${approved ? '' : go}${waitsLink(id, sound, 'btn')}</div>`}${error ? html`<p class="say bad" role="alert">${error}</p>` : ''}</section>`;
}
