// "Ask for changes" on the Edit screen (pure views): the panel that stands beside his words with his wish, the wait, and the answer as a list he ticks; and
// the one line over the text while the panel is closed. Data in, escaped markup out. No style attribute. The panel's frame: css/effects.css .fxp.
import { html } from '../../core/html.js';
import { fmt } from '../../strings/en.js';
import { ASK as A } from '../../strings/en.ask.js';

const MOST = 400; // letters of a wish (the server's REQUEST_MAX)

/** The way in, inside More. */
export const askEntry = () => html`<button type="button" class="btn" data-askfor="open">${A.open}</button>`;

const press = (what, label, { main = false, small = true, off = false, busy = false, aria = '' } = {}) => html`<button type="button" class="btn${small ? ' sm' : ''}${main ? ' k' : ''}" data-askfor="${what}"${aria ? html` aria-label="${aria}"` : ''}${off || busy ? html` aria-disabled="true"` : ''}${busy ? html` aria-busy="true"` : ''}>${label}</button>`;

const reader = (who) => (A.reads[who] ? html`<p class="fxp-help">${A.reads[who]}</p>` : '');

/** form: { text, wishes: [key], reader, again, main (its button is the black one), busy } */
function formView({ text, wishes, reader: who, again, main, busy }) {
  return html`<div class="afc-form"><label class="lb" for="e-ask-text">${A.box}</label><textarea id="e-ask-text" rows="3" maxlength="${MOST}" aria-describedby="e-ask-help">${text}</textarea>
<p class="fxp-help" id="e-ask-help">${A.boxHelp}</p>${press('send', again ? A.again : A.send, { main, small: false, busy })}${reader(who)}
<div class="afc-wishes"><p class="fxp-help">${A.start}</p>${wishes.map((key) => html`<button type="button" class="fe-b" data-askfor="wish:${key}">${A.wishes[key]}</button>`)}<p class="fxp-help">${A.can}</p></div></div>`;
}

const wordView = ({ text, mark }) => (mark === 'del' ? html`<del>${text}</del> ` : mark === 'ins' ? html`<ins>${text}</ins> ` : html`${text} `);

function itemView(it, { ticked, misfit, playing, off, busy }) {
  const name = html`<b class="afc-what" id="e-ask-w${it.index}">${it.what}</b>`;
  const pick = off ? html`<span class="afc-pick">${name}</span>` : html`<label class="afc-pick"><input type="checkbox" data-askpick="${it.index}"${ticked ? html` checked` : ''}${busy ? html` disabled` : ''}>${name}</label>`;
  const play = it.play ? press(`play:${it.index}`, playing ? A.stop : A.play, { aria: playing ? A.stop : fmt(A.playFrom, { time: it.time }) }) : '';
  return html`<li class="afc-item${playing ? ' on' : ''}">${pick}<span class="afc-when">${it.time || (it.k === null ? A.whole : '')}</span>${it.words.length ? html`<p class="afc-words">${it.words.map(wordView)}</p>` : ''}${it.why ? html`<p class="afc-why">${it.why}</p>` : ''}${it.check ? html`<p class="afc-check">${A.check}</p>` : ''}${misfit ? html`<p class="say bad">${misfit}</p>` : ''}${play}</li>`;
}

const count = (n, one, many) => (n === 1 ? one : fmt(many, { n }));
const foldView = (reasons) => (reasons.length ? html`<details class="afc-more"><summary>${count(reasons.length, A.skippedOne, A.skippedMany)}</summary><ul>${reasons.map((r) => html`<li>${r}</li>`)}</ul></details>` : '');

const cureView = (href) => (href ? html`<a class="btn" href="${href}">${A.settings}</a>` : '');

/** list: { items, ticks: Set, misfits: Map, playing (the item that plays, or null), off: { text, href } why it can only be read here now, or null, busy, main, left: { reasons, cut } } */
function listView({ items, ticks, misfits, playing, off, busy, main, left }) {
  const n = items.filter((it) => ticks.has(it.index)).length;
  const rows = items.map((it) => itemView(it, { ticked: ticks.has(it.index), misfit: misfits.get(it.index), playing: playing === it.index, off, busy }));
  const acts = off ? html`<p class="fxp-note">${off.text}</p>${cureView(off.href)}` : html`<div class="afc-acts">${press('do', busy ? A.doing : n === 0 ? A.doNone : count(n, A.doOne, A.doMany), { main: main && n > 0, small: false, off: n === 0, busy })}${press('none', A.none, { small: false, off: busy })}</div>`;
  return html`<p class="afc-count"><b>${count(items.length, A.one, A.many)}</b>${off ? '' : html` <span class="fxp-help">${A.still}</span>`}</p><ol class="afc-list">${rows}</ol>${left.cut ? html`<p class="fxp-help">${A.cut}</p>` : ''}${foldView(left.reasons)}${acts}`;
}

const offerView = ({ text, href, can, main, busy }) => html`<p class="afc-off">${text}</p>${can ? press('on', busy ? A.turningOn : A.turnOn, { main, small: false, busy }) : cureView(href)}`;

const waitView = ({ wish, late }) => html`<p class="afc-wait"><b>${late ? A.slow : A.working}</b></p>${wish ? html`<p class="fxp-on">${fmt(A.workingFor, { wish })}</p>` : ''}<p class="fxp-help">${A.workingNote}</p>${late ? press('look', A.look) : ''}`;

const doneView = ({ n, undo, play }) => html`<div class="afc-done"><p><b>${count(n, A.doneOne, A.doneMany)}</b></p><div class="afc-acts">${play ? press('hear', A.playChanged) : ''}${undo ? press('undo', A.undo) : ''}</div></div>`;

/**
 * offer: { text, href, can, main, busy } while the switch is off, with the switch when he can turn it on (offerOf); hinder: { text, href } when he cannot ask here now; say: { text, bad } what the last press did; done: { n, undo, play } after "Do these"; wait: { wish, late };
 * empty: { reply, left } an answer with nothing in it; list, form: see above. Only what is given is drawn. What comes and goes over the form stands in one
 * element, so that the box he types in stays the same one (core/draw-parts.js goes by place).
 */
export function askPanel({ offer = null, hinder = null, say = null, done = null, wait = null, empty = null, list = null, form = null }) {
  return html`<section class="fxp ask" aria-labelledby="e-ask-title"><div class="fxp-head"><h2 id="e-ask-title" tabindex="-1">${A.title}</h2>${press('close', A.close)}</div>
<div class="afc-now">${offer ? offerView(offer) : ''}${hinder ? html`<p class="afc-off">${hinder.text}</p>${cureView(hinder.href)}` : ''}${say ? html`<p class="say${say.bad ? ' bad' : ''}">${say.text}</p>` : ''}${done ? doneView(done) : ''}${wait ? waitView(wait) : ''}${empty ? html`<p><b>${A.empty}</b></p>${empty.reply ? html`<p>${empty.reply}</p>` : ''}${foldView(empty.left.reasons)}` : ''}</div>${list ? listView(list) : ''}${form ? formView(form) : ''}</section>`;
}

/** The line over the text while the panel is closed: only when there is something to know. phase: asking, ready (n items), failed or stale. */
export function askLine({ phase, n = 0 }) {
  const text = phase === 'asking' ? A.lineWorking : phase === 'failed' ? A.lineFailed : phase === 'stale' ? A.lineStale : phase === 'ready' ? (n ? count(n, A.lineReadyOne, A.lineReadyMany) : A.lineEmpty) : '';
  return text ? html`<p class="afc-line"><span>${text}</span>${press('show', A.lineShow)}</p>` : '';
}
