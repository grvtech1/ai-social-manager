// UI3 D1c: "Post it now" under "Your posts", and its question. Pure: offers and flow state in, markup out.
import { html } from '../../core/html.js';
import { STRINGS, fmt } from '../../strings/en.js';
import { postExtra } from '../../strings/en.post-extra.js';
import { askView } from './ask.view.js';

const W = postExtra.catchUp;
const NAME = STRINGS.post.platform;

/** The confirm names the platform; while publishing is paused it says the post cannot go out yet. */
function question(offer, busy, { paused }) {
  const name = NAME[offer.platform];
  const lines = [fmt(W.say, { name }), paused ? W.paused : ''];
  return askView({ name: 'catch-ask', attr: 'catch', title: fmt(W.title, { name }), lines, keep: W.keep, confirm: fmt(W.confirm, { name }), working: W.working, busy });
}

export function catchUpView(offers, { asking = null, busy = false } = {}, held = { paused: false }) {
  if (!offers.length && !asking) return '';
  const line = (o) => html`<div class="cu"><span>${fmt(W.line, { name: NAME[o.platform] })}</span><button type="button" class="btn sm pa-btn" data-catch="open" data-platform="${o.platform}" aria-label="${fmt(W.buttonFor, { name: NAME[o.platform] })}"${asking ? html` aria-disabled="true"` : ''}>${W.button}</button></div>`;
  return html`<div class="catch">${offers.map(line)}${asking ? question(asking, busy, held) : ''}</div>`;
}
