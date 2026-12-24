// App v5 P1B (PR B4): the "needs a new OK" strip, the same markup as the Post screen's (css/post.css .confirm).
// `attr` = the data attribute the page listens on (data-hk, data-ask, data-le), with the value "confirm" or "cancel". `off` = both buttons disabled (while it saves).
import { html } from '../../core/html.js';

export const confirmView = ({ title, why, yes, no, attr, hold = false, off = false }) => html`<div class="confirm" role="alert"${hold ? html` tabindex="-1" data-hold="${attr}"` : ''}><b>${title}</b><span>${why}</span><div class="acts"><button type="button" class="btn sm k" data-${attr}="confirm"${off ? html` disabled` : ''}>${yes}</button><button type="button" class="btn sm" data-${attr}="cancel"${off ? html` disabled` : ''}>${no}</button></div></div>`;
