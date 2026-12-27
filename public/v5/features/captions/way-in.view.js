// The quiet way to "Captions and sound" from Make and from Check, for a video that speaks with the app's voice.
import { html } from '../../core/html.js';
import { CD } from '../../strings/en.captions.js';

/** from: 'make' | 'check', so the screen's Back goes where he came from. */
export const captionsLink = (id, from) => html`<a class="link cd-way" href="#/captions/${encodeURIComponent(id)}?from=${from}">${CD.title}</a>`;
