// "Try another opening" on the Edit screen (pure view): the way in under his video, and the paper slip over his words. No style attribute.
import { html } from '../../core/html.js';
import { fmt } from '../../strings/en.js';
import { OPENINGS as O } from '../../strings/en.openings.js';
import { icon } from '../../ui/icons.js';

/** Beside "Play a part" (play-part.view.js). */
export const wayIn = (open) => html`<button type="button" class="btn sm" id="e-op-open" data-opening="open" aria-expanded="${open ? 'true' : 'false'}">${O.open}</button>`;

/** "Skip the greeting too", under the words of the result: what is left out when it is ticked, or why the greeting stays. */
const greetView = ({ key, skip }, saving) => html`<div class="op-greet"><button type="button" class="op-skip" role="checkbox" aria-checked="${skip.on ? 'true' : 'false'}" data-opening="skip:${key}"${skip.why || skip.on ? html` aria-describedby="e-op-greet"` : ''}${skip.why || saving ? html` aria-disabled="true"` : ''}><i aria-hidden="true"></i>${O.skip}</button>${skip.why || skip.on ? html`<p class="op-help" id="e-op-greet">${skip.why || fmt(O.leftOut, { words: skip.words })}</p>` : ''}</div>`;

function stripView(x, { black, playing, getting, saving, lang }) {
  const press = (what, label, { small = false, mark = '' } = {}) => html`<button type="button" class="btn${small ? ' op-less' : ''}${black === `${what}:${x.key}` ? ' k' : ''}" data-opening="${what}:${x.key}" aria-label="${fmt(O.of, { what: label, name: x.name })}"${saving ? html` aria-disabled="true"` : ''}>${mark ? icon(mark, { small: true }) : ''}${label}</button>`;
  const heard = (what, label, key, opts) => (playing === key ? press(what, O.stop, { ...opts, mark: 'pause' }) : getting === key ? press(what, O.getting) : press(what, label, opts));
  const help = [x.how, x.advice].filter(Boolean).join(' ');
  const greet = x.skip ? greetView(x, saving) : '';
  return html`<li class="op-strip${playing.split(':')[0] === x.key ? ' on' : ''}" data-key="${x.key}"><h3 class="op-tag">${x.name}</h3>${x.use ? '' : html`<span class="stamp op-stamp">${O.now}</span>`}<div class="op-said"><p class="op-words"${lang ? html` lang="${lang}"` : ''}>“${x.words}”</p>${help ? html`<p class="op-help">${help}</p>` : ''}${greet}</div><div class="op-acts">${x.place ? heard('left', O.left, `${x.key}:left`, { small: true }) : ''}${heard('hear', O.hear, x.key, { mark: 'play' })}${x.use ? press('use', saving === x.key ? O.saving : O.use) : ''}</div></li>`;
}

/** The sentence he chose, at its place while the server looks at it (on a long recording that takes seconds), or with the reason why it cannot come first. */
const tryingView = ({ words, why }, lang) => html`<li class="op-strip" data-key="own"><h3 class="op-tag">${O.name.own}</h3><div class="op-said"><p class="op-words"${lang ? html` lang="${lang}"` : ''}>“${words}”</p>${why === undefined ? html`<p class="op-help">${O.getting}</p>` : html`<p>${why}</p>`}</div></li>`;

/** What is said beside the title now. */
export function nowLine({ strips = [], playing = '', busy = false, none = '', note = '' }) {
  if (playing) return playing.endsWith(':left') ? O.hearingLeft : fmt(O.hearing, { name: O.name[playing] });
  return note || none || (busy && !strips.length ? O.reading : '');
}

const doneView = (text) => html`<section class="op-slip op-line"><p id="e-op-done" tabindex="-1">${text}</p><button type="button" class="btn sm" data-opening="close">${O.close}</button></section>`;
const pickView = (note) => html`<section class="op-slip op-line op-pick" aria-label="${O.open}"><p>${note || O.pick}</p><button type="button" class="btn sm" data-opening="cancel">${O.cancel}</button></section>`;

/**
 * phase: 'open', 'pick' (he presses a sentence) or 'done' (one was taken: `done` says so). strips: stripsOf(); black: blackOf(); playing: the key of what is heard, with ':left' for the place
 * a sentence leaves; getting: the one whose plan is on its way; busy: the answer is on its way; trying: { words, why }: the sentence it is about, why: it was refused; failed: why there is none; none: no other opening, in words; note: what a press led to; saving: the key that is being saved.
 */
export function openingsView({ phase, strips = [], black = '', playing = '', getting = '', busy = false, trying = null, failed = '', none = '', note = '', saving = '', done = '', lang = '' }) {
  if (phase === 'done') return doneView(done);
  if (phase === 'pick') return pickView(note);
  const chosen = strips.some((x) => x.key === 'own');
  return html`<section class="op-slip" aria-labelledby="e-op-h"${busy || getting ? html` aria-busy="true"` : ''}><header class="op-head"><h2 id="e-op-h" tabindex="-1">${O.title}</h2><p class="op-now">${nowLine({ strips, playing, busy, none, note })}</p><button type="button" class="btn sm" data-opening="close">${O.close}</button></header>
${failed ? html`<div class="op-line"><p class="op-bad">${failed}</p><button type="button" class="btn k" data-opening="again">${O.again}</button></div>` : strips.length ? html`<ul class="op-list">${strips.map((x) => [stripView(x, { black, playing, getting, saving, lang }), x.key === 'asis' && trying ? tryingView(trying, lang) : ''])}</ul><div class="op-foot"><button type="button" class="btn sm${black === 'choose' ? ' k' : ''}" data-opening="pick"${saving ? html` aria-disabled="true"` : ''}>${chosen ? O.chooseAgain : O.choose}</button></div>` : ''}</section>`;
}
