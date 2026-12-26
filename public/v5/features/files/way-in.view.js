// The quiet ways to "Your files" from other screens: Home, the Edit screen's tunes, a Make shot that plays his recording.
import { html } from '../../core/html.js';
import { FILES as F } from '../../strings/en.files.js';

/** On Home, under the Calendar's own line and drawn the same way. */
export const filesLink = () => html`<p class="cal-wk-more"><a class="link" href="#/files" data-focus="week:files">${F.wayIn}</a></p>`;
export const tunesLink = () => html`<p class="fxp-help"><a class="link" href="#/files?kind=music">${F.tunes}</a></p>`;
export const recordingsLink = () => html`<p class="mk-why"><a class="link" href="#/files?kind=screens">${F.seeRecordings}</a></p>`;
