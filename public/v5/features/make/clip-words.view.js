// UI3, the AI clip of one line: what stands under "Make this shot": the model (one for all videos), the minutes and what is
// left of the week, and the free way by hand through Flow. Pure: state + line + ui in, markup out.
import { html } from '../../core/html.js';
import { fmt } from '../../strings/en.js';
import { CLIP_WORDS as C } from '../../strings/en.make-files.js';

/** ui: { clipInfo (clip-words.model.js, or null while it loads), clipCopy: { lineId, ok, words } | null }. */
export function clipExtraView(state, line, { clipInfo = null, clipCopy = null } = {}) {
  if (line?.look !== 'clip') return '';
  const info = clipInfo?.versionId === state.versionId ? clipInfo : null;
  const minutes = info?.minutes[line.lineId] ?? null;
  const account = info?.account ?? null;
  const copied = clipCopy?.lineId === line.lineId ? clipCopy : null;
  const failed = info?.failed ? html`<div class="cw-failed"><p class="mk-err" role="alert">${info.failed === 'words' ? C.failed : C.failedFlow}</p><button type="button" class="btn sm" data-cw="again">${C.again}</button></div>` : '';
  const cost = !info || info.failed === 'words' ? '' : account && !account.configured ? html`<p class="mk-why">${C.noAccount}</p>`
    : html`<p class="mk-why">${minutes === null ? C.timeUnknown : fmt(C.time, { n: minutes })}${account && account.left !== null ? html` ${fmt(C.week, { left: account.left, budget: account.budget })}` : ''} ${C.two}</p>`;
  const model = info?.engine ? html`<p class="mk-why">${fmt(C.model, { name: info.engine })} <a class="link" href="#/settings/system">${C.settings}</a></p>` : '';
  const said = copied ? (copied.ok ? html`<p class="cw-said" role="status">${C.copied}</p>`
    : html`<p class="mk-err" role="alert">${copied.words ? C.copyFailed : C.writeFirst}</p>${copied.words ? html`<textarea class="mk-ta" rows="4" readonly aria-label="${C.wordsLabel}">${copied.words}</textarea>` : ''}`) : '';
  return html`<div class="cw">${failed}${cost}${model}<div class="cw-flow"><button type="button" class="btn sm" data-cw="copy">${C.copy}</button>${info?.flowUrl ? html`<a class="btn sm" href="${info.flowUrl}" target="_blank" rel="noopener">${C.open}</a>` : ''}</div>${said}<p class="mk-why">${C.back}</p></div>`;
}
