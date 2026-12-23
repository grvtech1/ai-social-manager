// UI3 D1c: the Facebook cut's player and its OK. Pure: model and flow state in, markup out. The player and the buttons are drawn apart,
// so opening the question does not load the video again.
import { html } from '../../core/html.js';
import { postExtra } from '../../strings/en.post-extra.js';
import { afterPost } from '../../strings/en.after-post.js';
import { askView } from './ask.view.js';

const W = postExtra.fbCut;

export const fbCutView = (url) => (url
  ? html`<section class="fbcut" aria-labelledby="fbc-h"><h3 class="sh" id="fbc-h">${W.title}</h3><video controls preload="metadata" playsinline src="${url}" aria-label="${W.title}"></video><p class="d">${W.watch}</p><div id="p-fbcut-acts"></div></section>`
  : '');

/** The button and its question. A phone may not confirm (src/web/phone.js): the button is off and says where to do it. */
export function fbActsView({ asking = null, busy = false } = {}, { phone = false } = {}) {
  const off = phone ? html` disabled aria-describedby="fbc-why"` : asking ? html` aria-disabled="true"` : '';
  const button = html`<button type="button" class="btn sm y pa-btn" data-fbok="open"${off}>${W.button}</button>`;
  const why = phone ? html` <span class="d" id="fbc-why">${afterPost.laptopOnly}</span>` : '';
  const question = asking && !phone ? askView({ name: 'fb-ask', attr: 'fbok', title: W.ask, lines: [W.say], keep: W.keep, confirm: W.confirm, working: W.working, busy }) : '';
  return html`${button}${why}${question}`;
}
