// UI3 step 9 (S2): the decision as markup. The bar holds what to do next in words and the ONE main button; the side holds where it goes (the same
// rows as the video Post screen: logo, name, why it is off, a switch), "Send to Facebook again" and "I posted it myself". Pure: model in, markup out;
// no style attributes. The questions (Post, Reject, Send to Facebook again) are native dialogs: askView.
import { html } from '../../core/html.js';
import { icon } from '../../ui/icons.js';
import { PIC } from '../../strings/en.pictures.js';
import { fmt } from '../../strings/en.js';
import { LOGO } from '../post/post.view.js';
import { NAME } from '../../../v2/features/posts/publish-words.js';
import { MAKE } from '../../strings/en.pictures-make.js';
import { againAskView } from './again.view.js';
import { MORE } from '../../strings/en.pictures-more.js';

const A = PIC.act;
const R = PIC.rows;

/** The way on that can stand behind a problem. */
const WAY = Object.freeze({ new: Object.freeze({ href: '#/pictures/new', text: MAKE.again.toNew }), list: Object.freeze({ href: '#/pictures', text: MAKE.new.error.toList }) });

/** The line that tells him what happened (a live region): a lost reply is an alert, a refusal too, a success is a status. */
function sayView(st) {
  const text = st.hold || st.error;
  const way = WAY[st.way] ? html` <a class="link" href="${WAY[st.way].href}">${WAY[st.way].text}</a>` : '';
  if (text) return html`<p class="pic-say" id="pic-say" role="alert" tabindex="-1">${text}${way}</p>`;
  return st.done ? html`<p class="pic-say" id="pic-say" role="status" tabindex="-1">${st.done}</p>` : '';
}

function mainView(main, st) {
  const why = main.disabled && main.reason && !st.hold && !st.busy ? main.reason : '';
  const button = html`<button type="button" class="btn k pic-main" data-pic="${main.key}" data-focus="main"${st.busy ? html` aria-busy="true"` : ''}${why ? html` aria-describedby="pic-why"` : ''}${main.disabled ? html` disabled` : ''}>${main.label}</button>`;
  const anyway = main.anyway && why ? html`<button type="button" class="btn pic-anyway" data-pic="anyway" data-focus="anyway">${MORE.small.anyway}</button>` : '';
  return { button: html`${anyway}${button}`, why: why ? html`<p class="pic-bar-why" id="pic-why">${why}</p>` : '' };
}

const againButton = html`<button type="button" class="btn pic-again-btn" data-pic="rewrite" data-focus="rewrite">${MAKE.again.open}</button>`;

/** The bar under the post: what to do next, why a grey button is grey, Reject and the main button. */
export function barView(c, st) {
  const main = c.main ? mainView(c.main, st) : null;
  const reject = c.reject ? html`<button type="button" class="btn pic-reject" data-pic="reject" data-focus="reject">${A.reject}</button>` : '';
  const rewrite = c.rewrite === 'bar' ? againButton : '';
  const off = c.toolsOff ? html`<p class="pic-bar-why pic-bar-off">${MORE.single.saveOff}</p><a class="link pic-bar-way" href="#/settings/ai">${MORE.single.offLink}</a>` : '';
  const acts = main || reject || rewrite || off ? html`<div class="pic-bar-acts">${reject}${rewrite}${main?.button ?? ''}${off}</div>` : '';
  return html`<div class="pic-bar-in"><div class="pic-bar-text">${sayView(st)}<p class="pic-bar-line">${c.sentence}</p>${main?.why ?? ''}</div>${acts}</div>`;
}

const switchView = (r, locked) => html`<button type="button" class="tg${r.on ? ' on' : ''}" role="switch" aria-checked="${r.on ? 'true' : 'false'}" data-pic="toggle" data-place="${r.key}" data-focus="place:${r.key}" aria-label="${r.name}"${r.canPost && !locked ? '' : html` disabled`}><span class="trk" aria-hidden="true"></span>${r.on ? R.on : R.off}</button>`;

function rowView(r, { switches, locked, shared }) {
  const link = r.posted && r.url ? html` <a class="link" href="${r.url}" rel="noopener noreferrer" target="_blank">${R.postedLink}</a>` : '';
  const words = r.posted ? R.posted : r.canPost ? r.note : shared && r.reason === shared ? R.cannotYet : r.reason; // a reason every place has is said once, in the bar
  const sw = switches && !r.posted ? switchView(r, locked) : '';
  return html`<div class="pl${r.posted || r.canPost ? '' : ' bad'}"><span class="lg lg-${r.key}">${icon(LOGO[r.key])}</span><div><b>${r.name}</b><span class="d">${words}${link}</span></div><div class="rt">${sw}</div></div>`;
}

function markView(c, ui) {
  if (!c.markable.length) return '';
  const radios = c.markable.map((k) => html`<label class="pic-radio"><input type="radio" name="pic-place" value="${k}"${ui.markPlatform === k || c.markable.length === 1 ? html` checked` : ''}><span>${NAME[k]}</span></label>`);
  return html`<details class="pic-mark"${ui.markOpen ? html` open` : ''}><summary class="pic-summary" data-focus="mark">${c.markable.length === 1 ? fmt(A.markOpenOne, { place: NAME[c.markable[0]] }) : A.markOpen}</summary>
<div class="pic-mark-body"><fieldset class="pic-radios"><legend>${PIC.mark.which}</legend>${radios}</fieldset><label class="pic-lab" for="pic-link">${PIC.mark.link}</label><input class="pic-in" type="text" id="pic-link" inputmode="url" autocomplete="off" value="${ui.markUrl ?? ''}"><button type="button" class="btn sm" data-pic="mark" data-focus="mark-go">${A.markDo}</button></div></details>`;
}

/** "Write it again" for a post he can still use: it stands with the slides (arrange.view.js), out of the way of Approve. */
export const rewriteRow = (c) => (c.rewrite === 'slides' ? html`<div class="pic-again-row"><p>${MAKE.again.lead}</p>${againButton}</div>` : '');

/** The side: where it goes (rows), Send to Facebook again, I posted it myself. Nothing at all when none of them applies. `ui` = { markOpen, markPlatform, markUrl }. */
export function nextView(c, st, ui = {}) {
  if (!c.rows) return '';
  const switches = c.main?.key === 'post';
  const again = c.again ? html`<button type="button" class="btn sm" data-pic="again" data-focus="again">${A.sendAgain}</button>` : '';
  return html`<section class="pic-where" aria-labelledby="pic-where-h"><h2 id="pic-where-h" class="pic-h">${R.heading}</h2><div class="plats">${c.rows.map((r) => rowView(r, { switches, locked: Boolean(st.hold || st.busy), shared: c.shared }))}</div>${again}</section>${markView(c, ui)}`;
}

const LIST = new Intl.ListFormat('en', { style: 'long', type: 'conjunction' });

/** The question that stands before anything public, or before a rejection: a native dialog (opened with showModal by the page). '' when none is open. */
export function askView(c, st) {
  const ask = st.ask;
  if (!ask) return '';
  if (ask.kind === 'rewrite') return againAskView(ask, st.again);
  const Q = PIC.ask;
  const parts = ask.kind === 'post'
    ? { title: Q.postTitle.replace('{names}', LIST.format(ask.platforms.map((k) => NAME[k]))), body: Q.postBody, yes: Q.postYes, no: Q.postNo }
    : ask.kind === 'again' ? { title: Q.againTitle, body: Q.againBody, yes: Q.againYes, no: Q.againNo }
      : { title: Q.rejectTitle, body: Q.rejectBody, yes: Q.rejectYes, no: Q.rejectNo };
  const field = ask.kind === 'reject'
    ? html`<label class="pic-lab" for="pic-reason">${Q.rejectLabel}</label><textarea class="pic-in pic-reason" id="pic-reason" maxlength="300" rows="3">${st.reason}</textarea>${st.error ? html`<p class="pic-dlg-err" role="alert">${st.error}</p>` : ''}`
    : '';
  return html`<dialog class="pic-dlg" id="pic-dialog" role="alertdialog" aria-labelledby="pic-dt" aria-describedby="pic-db"><h2 id="pic-dt">${parts.title}</h2><p id="pic-db">${parts.body}</p>${field}
<div class="pic-dlg-acts"><button type="button" class="btn" data-pic="cancel" data-focus="cancel">${parts.no}</button><button type="button" class="btn k" data-pic="confirm" data-focus="confirm">${parts.yes}</button></div></dialog>`;
}
