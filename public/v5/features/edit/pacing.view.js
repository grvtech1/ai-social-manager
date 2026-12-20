// P10 E2: the pacing panel (#e-pace) of the Edit screen. Pure: model in, escaped markup out, no style attribute. Drawn only when
// "Show pacing hints in the editor" is on. Hints only: nothing here changes the video or promises a result.
import { html } from '../../core/html.js';
import { STRINGS, fmt } from '../../strings/en.js';
import { clockText } from './clock.model.js';

const P = STRINGS.pacing;
const CHIPS = Object.freeze([['not_now', P.notNow], ['meant_still', P.meantStill], ['need_time', P.needTime]]);

function rowText(h) {
  const idea = P.idea[h.kind] ?? P.idea.cut;
  const times = { from: clockText(h.from), to: clockText(h.to), s: Math.ceil(h.seconds), idea };
  return Number.isInteger(h.line) ? fmt(P.row, { ...times, where: fmt(P.lineLabel, { n: h.line }) }) : fmt(P.rowTime, times);
}

function hintView(h, { canWrite, reason, busy }) {
  const why = `pw-${h.key}`;
  const chips = CHIPS.map(([code, label]) => html`<button type="button" class="btn sm" data-pdismiss="${h.key}" data-reason="${code}"${!canWrite || busy ? html` disabled` : ''}>${label}</button>`);
  return html`<li class="pace-row"><p class="pace-text">${rowText(h)}</p><p class="why">${P.help}</p>
<div class="acts"><button type="button" class="btn sm" data-pseek="${h.key}"${reason ? html` disabled aria-describedby="${why}"` : ''}>${P.seek}</button>${reason ? html`<span class="why" id="${why}">${reason}</span>` : ''}</div>
<div class="acts" role="group" aria-label="${P.keep}"><span class="field-label">${P.keep}</span>${chips}</div></li>`;
}

/**
 * hints: what the server listed (at most 3); hidden: how many more it left out; canWrite: false on a phone (the chips are off and one line
 * says so, only when a hint is listed); needsRender: this version has no render yet (no hints, one line says so); ready: the video can be moved; stale: the edit is of an older version; busyKey: the hint being
 * saved; error: one line (the save failed, or the server's own sentence for a phone).
 */
export function pacingView({ hints = [], hidden = 0, canWrite = true, needsRender = false, ready = false, stale = false, busyKey = null, error = '' } = {}) {
  const reason = stale ? P.stale : ready ? '' : P.loading;
  const list = hints.length
    ? html`<ul class="plist">${hints.map((h) => hintView(h, { canWrite, reason, busy: busyKey === h.key }))}</ul>${hidden > 0 ? html`<p class="pcap">${fmt(P.cap, { shown: hints.length, hidden })}</p>` : ''}${canWrite ? '' : html`<p class="why">${P.laptop}</p>`}`
    : html`<p class="line">${needsRender ? P.needsRender : P.empty}</p>`;
  return html`<section class="box epace" aria-labelledby="e-pace-h"><h2 id="e-pace-h">${P.heading}</h2>${list}${error ? html`<p class="say bad" role="alert">${error}</p>` : ''}<p class="why">${P.footer}</p></section>`;
}
