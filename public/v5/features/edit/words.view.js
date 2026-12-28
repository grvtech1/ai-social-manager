// The heard words that are spelled right (pure markup): what stands under a sentence he has just corrected.
import { html } from '../../core/html.js';
import { WORDS } from '../../strings/en.words.js';

/** places: words.model.js morePlaces. */
export const moreView = (places) => html`<div class="estrip"><div class="esel" role="group" aria-label="${places.name}"><button type="button" class="btn sm" data-words="more">${places.name}</button><button type="button" class="btn sm" data-words="leave">${WORDS.leave}</button></div></div>`;
