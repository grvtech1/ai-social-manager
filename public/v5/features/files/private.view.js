// UI3 "Your files": private text in one screen recording, the inside of its <dialog>. Pure HTML: what was found (the kind,
// a masked label, from when to when) beside the hidden copy, which is drawn apart so a press does not restart it.
import { html } from '../../core/html.js';
import { icon } from '../../ui/icons.js';
import { fmt } from '../../strings/en.js';
import { PRIVATE as P } from '../../strings/en.files-more.js';
import { canChoose, changesOf, itemsOf, redrawLines, spanText, timeText, verdictOf, verdictText } from './private.model.js';

export const PRIVATE_DIALOG = html`<dialog class="fl-dlg fl-scandlg" id="fl-scandlg" aria-labelledby="fl-scan-h"><div id="fl-scanhead"></div>
<div class="fl-dmain"><div class="fl-scan-copy"><div class="fl-preview" id="fl-scanvideo"></div><p class="fl-help" id="fl-scancap"></p></div><div id="fl-scanbody"></div></div>
<p class="sr" id="fl-scansay" role="status"></p></dialog>`;

export const scanHeadView = (name) => html`<div class="fl-dhead"><h2 id="fl-scan-h">${fmt(P.title, { name })}</h2><button type="button" class="btn sm" data-scan="close" data-focus="scan:close">${icon('close', { small: true })}${P.close}</button></div>`;

export const scanVideoView = (src) => (src ? html`<video src="${src}" controls preload="metadata" playsinline muted aria-label="${P.player}"></video>` : html`<p class="fl-gone">${P.gone}</p>`);

const off = (yes) => (yes ? html` aria-disabled="true"` : '');

function rowView(item, { picked, at, choosing }) {
  const time = timeText(item.t0);
  return html`<li class="fl-found${item.hidden ? '' : ' is-shown'}${at === item.id ? ' is-at' : ''}">
<label class="fl-found-pick">${choosing ? html`<input type="checkbox" data-pick="${item.id}" data-focus="pick:${item.id}" aria-label="${fmt(P.tick, { kind: item.kind, label: item.label })}"${picked.has(item.id) ? html` checked` : ''}>` : ''}<span><b>${item.kind}</b> <span class="fl-mask">${item.label}</span></span></label>
<p class="fl-found-when">${spanText(item.t0, item.t1)} <span class="fl-state">${item.hidden ? P.hidden : P.shown}</span></p>
<button type="button" class="btn sm" data-see="${item.id}" data-focus="see:${item.id}" aria-label="${fmt(P.seeHeard, { kind: item.kind, label: item.label, time })}">${fmt(P.see, { time })}</button></li>`;
}

function chooseView(items, ui, lines) {
  const toShow = changesOf(items, ui.picked, true).length;
  const toHide = changesOf(items, ui.picked, false).length;
  const busy = ui.busy !== '';
  return html`<div class="fl-choose"><p class="fl-draws" id="fl-draws">${[P.drawn, ...lines].join(' ')}</p>
${toShow || toHide ? '' : html`<p class="fl-help">${P.tickFirst}</p>`}
<div class="fl-del-acts"><button type="button" class="btn" data-scan="show" data-focus="scan:show" aria-describedby="fl-draws"${off(busy || !toShow)}>${toShow ? fmt(P.show, { n: toShow }) : P.showNone}</button>
<button type="button" class="btn" data-scan="hide" data-focus="scan:hide" aria-describedby="fl-draws"${off(busy || !toHide)}>${toHide ? fmt(P.hide, { n: toHide }) : P.hideNone}</button></div></div>`;
}

/**
 * answer = the server's (null while asked or when it could not be read). ui = { picked: Set, at, busy: '' | 'send' | 'scan',
 * problem, failed: why the answer could not be read }. usedIn = the recording's places, from the list.
 */
export function scanBodyView(answer, ui, usedIn = []) {
  const problem = ui.problem ? html`<p class="fl-problem" role="alert">${ui.problem}</p>` : '';
  if (!answer) {
    return ui.failed
      ? html`<p class="fl-problem" role="alert">${fmt(P.loadFailed, { why: ui.failed })}</p><button type="button" class="btn" data-scan="retry" data-focus="scan:retry">${P.retry}</button>`
      : html`<p class="fl-working">${P.asking}</p>`;
  }
  const verdict = verdictOf(answer);
  const items = itemsOf(answer);
  const choosing = canChoose(verdict.code);
  const running = verdict.code === 'running';
  const lines = redrawLines(answer.redraw, usedIn);
  const earlier = items.length && !choosing ? html`<p class="fl-help">${P.earlier}</p>` : '';
  const first = verdict.code === 'none';
  return html`<p class="fl-verdict is-${verdict.code}">${verdictText(verdict)}</p>${running ? html`<span class="fl-busy" aria-hidden="true"></span>` : ''}${earlier}
${items.length ? html`<ul class="fl-founds" aria-label="${P.list}">${items.map((item) => rowView(item, { picked: ui.picked, at: ui.at, choosing }))}</ul>` : ''}
${choosing && items.length ? chooseView(items, ui, lines) : ''}${problem}
<div class="fl-again">${first ? html`<p class="fl-help">${[P.drawn, ...lines].join(' ')}</p>` : running ? '' : html`<p class="fl-help">${[P.drawnAgain, ...lines].join(' ')}</p>`}
<button type="button" class="btn${first ? ' y' : ''}" data-scan="scan" data-focus="scan:scan"${off(running || ui.busy !== '')}>${ui.busy === 'scan' ? P.starting : first ? P.look : P.again}</button></div>`;
}

/** The part of a screen recording's own sheet (detail.view.js): where it stands, and the way in. `scan` = a verdict, or null while asked. */
export function privateSummaryView(scan) {
  return html`<div class="fl-priv"><h3>${P.heading}</h3><p class="fl-verdict is-${scan?.code ?? 'asking'}">${!scan ? P.asking : scan.code === 'unknown' ? P.unknown : verdictText(scan)}</p>
<button type="button" class="btn" data-act="private" data-focus="private">${scan?.code === 'none' ? P.look : P.open}</button></div>`;
}
