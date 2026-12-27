// UI3 step 9: the two small ways in to Picture posts. A link on My videos, and a count on Home. Pure: markup only; no style attributes.
import { html } from '../../core/html.js';
import { PIC } from '../../strings/en.pictures.js';
import { fmt } from '../../strings/en.js';

const W = PIC.waiting;


/** The box in Home's side column: nothing at all when no picture post waits. */
export const waitingView = (n) => (n > 0
  ? html`<section class="sbox pic-wait"><h2>${W.heading}</h2><p>${n === 1 ? W.one : fmt(W.many, { n })}</p><a class="link" href="#/pictures">${W.open}</a></section>`
  : '');
