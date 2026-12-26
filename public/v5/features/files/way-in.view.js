// The quiet ways to "Your files" from other screens: Home, the Edit screen's tunes, a Make shot that plays his recording.
import { html } from '../../core/html.js';
import { FILES as F } from '../../strings/en.files.js';

/** On Home: one line of its own under the week. It is not part of the week strip, whose head holds the Calendar's link. */
export const filesLink = () => html`<p class="fl-wayin"><a class="link" href="#/files">${F.wayIn}</a></p>`;
export const tunesLink = () => html`<p class="fxp-help"><a class="link" href="#/files?kind=music">${F.tunes}</a></p>`;
export const recordingsLink = () => html`<p class="mk-why"><a class="link" href="#/files?kind=screens">${F.seeRecordings}</a></p>`;
