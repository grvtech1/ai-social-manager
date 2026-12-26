// The looks a picture post can have, as covers he can pick: used by a new post and by "Write it again". Pure: model in, markup out; no style attributes.
// The app draws a cover the first time somebody asks for it, one after the other, so the pictures are in the markup only while the chooser is open.
import { html } from '../../core/html.js';
import { MAKE } from '../../strings/en.pictures-make.js';

const L = MAKE.look;

/** One look: its cover as a print with the name under it. The name stands there from the start; the picture comes when it is drawn. */
const lookView = (l, on, name) => html`<li><label class="pic-lk"><input type="radio" name="${name}" value="${l.id}"${on ? html` checked` : ''}><span class="pic-lk-print${l.src ? '' : ' pic-lk-blank'}" aria-hidden="true">${l.src ? html`<img src="${l.src}" alt="" decoding="async">` : l.mark}</span><span class="pic-lk-name">${l.name}</span><span class="pic-lk-help">${l.help}</span></label></li>`;

/** looks = the ones that suit; picked = the id in force; first = the choices without a cover of their own (the app's choice, the same look). */
export const looksView = ({ looks, picked, first, name = 'pic-look' }) => html`<ul class="pic-lks">${[...first, ...looks].map((l) => lookView(l, l.id === picked, name))}</ul><p class="muted pic-help">${L.sample}</p>`;

/** "Let the app choose": a blank print. */
export const AUTO = Object.freeze({ id: 'auto', name: L.auto, help: L.autoHelp, src: null, mark: '?' });
