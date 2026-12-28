// The first edit in the text: a thin scissor line where lines are out (it opens and shows them), and a small question at
// the end of a line that is asked about. Pure: data in, escaped markup out. No style attribute.
import { html } from '../../core/html.js';
import { icon } from '../../ui/icons.js';
import { fmt } from '../../strings/en.js';
import { FIRST as F } from '../../strings/en.first.js';
import { clockText } from './clock.model.js';
import { counted } from './first.view.js';

const small = (what, label, { mark = '', off = false, more = '' } = {}) => html`<button type="button" class="fe-b" data-first="${what}"${more ? html` aria-label="${label}: ${more}"` : ''}${off ? html` aria-disabled="true"` : ''}>${mark ? icon(mark, { small: true }) : ''}${label}</button>`;

/** The lines of one place, each with its reason, Hear and Put back (words that were in no line have nothing to put back). */
const outLines = (place, first) => html`<div class="fe-open" id="fe-open-${place.key}">${place.lines.map((l) => html`<p data-lineid="${l.id}"><span class="fe-said">${l.text}</span> <span class="fe-why">${F.why[l.why]}</span>${first.hear === 'on' ? small(`one:${l.k}`, F.hearWord, { mark: 'play', more: l.text }) : ''}${first.locked || l.why === 'unused' ? '' : small(`back:${l.k}`, F.back, { more: l.text })}</p>`)}</div>`;

/** Where lines are out. On the Cuts tab every place stands open, so its row is no button. */
export function scissorView(place, first, { open = place.open, fixed = false } = {}) {
  const row = html`${icon('cut')}<b>${counted('doneOut', place.n)}</b> <span>${clockText(place.seconds)}</span>`;
  return html`${fixed ? html`<p class="fe-cut">${row}</p>` : html`<button type="button" class="fe-cut" data-first="open:${place.key}" aria-expanded="${open ? 'true' : 'false'}"${open ? html` aria-controls="fe-open-${place.key}"` : ''}>${row}</button>`}${open ? outLines(place, first) : ''}`;
}

/** "1 of 3" at the end of a sentence that was said more than once. */
export const tellingMark = (k, { at, n, open }) => html` <button type="button" class="fe-n" data-first="tell:${k}" aria-expanded="${open ? 'true' : 'false'}" aria-label="${fmt(F.tellingSay, { at, n })}">${fmt(F.telling, { at, n })}</button>`;
/** The other tellings, under the sentence: each heard in its place, and used. */
export const tellingList = (k, { n, others, hear }) => html`<div class="fe-open">${others.map((o) => html`<p><span class="fe-why">${fmt(F.telling, { at: o.n, n })}</span><span class="fe-other">${o.text}</span>${hear === 'on' ? small(`told:${k}.${o.n}`, F.hearWord, { mark: 'play', more: o.text }) : ''}${small(`use:${k}.${o.n}`, F.use, { more: o.text })}</p>`)}</div>`;

/** Under the line that plays: keep it, and for a line said again the one it is like. */
export const keepBar = ({ key, kept, like, aside }) => html`<div class="fe-bar" data-key="${key}"><button type="button" class="btn sm" data-first="keepit" aria-pressed="${kept ? 'true' : 'false'}" aria-keyshortcuts="k">${kept ? icon('check', { small: true }) : ''}${kept ? F.kept : F.keepThis} <small class="fe-key">K</small></button>${like ? html`<p><b>${fmt(F.like, { time: like.time })}</b> "${like.text}"</p><button type="button" class="btn sm" data-first="like"${aside ? html` aria-disabled="true"` : ''}>${icon('play', { small: true })}${F.hearOne}</button>` : ''}</div>`;
export const keptMark = () => html` <span class="fe-kept">${F.kept}</span>`;

/** Listen, Keep and Cut on the line of speech nobody understood (doc.model.js `missed`). hear: 'on' | 'wait' (the preview is being made) | 'none'. A line of no plan (id null) can only be heard. */
export function missedActs({ k, id, missed }, { text, hear, locked }) {
  const answers = id !== null && !locked;
  return html` <span class="fe-one">${hear === 'none' ? '' : small(`one:${k}`, F.listen, { mark: 'play', more: text, off: hear === 'wait' })}${answers && missed !== 'kept' ? small(`keep1:${k}`, F.missedKeep, { more: text }) : ''}${answers && missed !== 'out' ? small(`cut1:${k}`, F.missedCut, { more: text }) : ''}</span>`;
}

/** The small question at the end of a line; a press on it shows what he can answer about this one line. */
export function askView(k, { kind, open, hear }) {
  return html` <button type="button" class="fe-doubt" data-first="ask:${k}" aria-expanded="${open ? 'true' : 'false'}">${F.ask[kind]}</button>${open ? html` <span class="fe-one">${hear === 'on' ? small(`one:${k}`, F.hearOne, { mark: 'play' }) : ''}${small(`cut1:${k}`, F.cutOne)}${small(`keep1:${k}`, F.keep)}</span>` : ''}`;
}
