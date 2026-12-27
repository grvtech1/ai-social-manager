// The strip for a take that was recorded and never saved, found in this browser's store (keep.browser.js). Pure: no inline style.
import { html } from '../../core/html.js';
import { fmt } from '../../strings/en.js';
import { FOUND as F } from '../../strings/en.record.js';
import { clock } from './capture.model.js';

const TIME = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' });
const DAY = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' });

/** "21:14" today, "26 Dec, 09:05" for another day. */
export const whenText = (at, now) => (new Date(at).toDateString() === new Date(now).toDateString() ? TIME.format(at) : `${DAY.format(at)}, ${TIME.format(at)}`);
export const sayFound = (take, now) => fmt(F.line, { when: whenText(take.startedAt, now), s: clock(take.seconds) });

const strip = (t, { busy, notes, now }) => html`<div class="rec-found-slip"><p class="rec-found-say">${sayFound(t, now)}</p>
<div class="rec-row"><button type="button" class="btn k" data-found="keep" data-id="${t.id}"${busy ? html` disabled` : ''}>${F.keep}</button><button type="button" class="btn" data-found="throw" data-id="${t.id}">${F.throw}</button></div>
${notes[t.id] ? html`<p class="rec-hint" role="alert">${notes[t.id]}</p>` : ''}</div>`;

const ask = (t, { now }) => html`<div class="confirm rec-found-ask" role="group" aria-labelledby="rec-found-q"><b id="rec-found-q">${fmt(F.ask, { when: whenText(t.startedAt, now) })}</b><span>${F.askSay}</span>
<div class="acts"><button type="button" class="btn sm" data-found="throw-cancel" data-id="${t.id}">${F.askNo}</button><button type="button" class="btn sm k" data-found="throw-yes" data-id="${t.id}">${F.askYes}</button></div></div>`;

/** takes = keep.found(); asking = the id he pressed Throw it away on; busy = a recording runs; notes = take id -> why Keep it did not work. */
export function foundView({ takes, asking = '', busy = false, notes = {}, now }) {
  const o = { busy, notes, now };
  return takes.map((t) => String(t.id === asking ? ask(t, o) : strip(t, o))).join('');
}
