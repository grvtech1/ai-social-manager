// W0.3: the stop-and-ask list under the Make page's voice row. Pure: the list state (voice-words.model.js) in, markup out.
// Simple English; the script's own word is shown as written (that is his data). No style attribute.
import { html } from '../../core/html.js';
import { icon } from '../../ui/icons.js';
import { STRINGS, fmt } from '../../strings/en.js';
import { rowsReady, typedOf, errorOf } from './voice-words.model.js';

const M = STRINGS.make;

export const needsTitle = (n) => fmt(n === 1 ? M.voiceNeedsTitleOne : M.voiceNeedsTitle, { n });

function longRow(w) {
  return html`<tr><th scope="row" class="vw-word">${w.word}</th><td class="vw-times">${w.times}</td><td class="vw-sound"><p class="mk-err vw-long">${icon('warn', { small: true })}<span>${M.voiceWordLong}</span></p></td></tr>`;
}

function rowView(vw, w, i) {
  if (w.tooLong) return longRow(w);
  const bad = errorOf(vw, w.key);
  return html`<tr><th scope="row" class="vw-word">${w.word}</th><td class="vw-times">${w.times}</td><td class="vw-sound"><input class="vw-in" type="text" lang="hi" maxlength="60" autocomplete="off" spellcheck="false" data-vw="${w.key}" value="${typedOf(vw, w.key)}" aria-label="${fmt(M.voiceInputAria, { word: w.word })}"${bad ? html` aria-invalid="true" aria-describedby="vw-err-${i}"` : ''}${vw.busy ? html` disabled` : ''}>${bad ? html`<p class="mk-err" id="vw-err-${i}" role="alert">${icon('warn', { small: true })}<span>${fmt(M.voiceWordBad, { chars: bad.chars.join(' ') })}</span></p>` : ''}</td></tr>`;
}

function listView(vw) {
  const on = rowsReady(vw) && !vw.busy;
  return html`<section class="vw" aria-labelledby="vw-title">
<h3 class="vw-title" id="vw-title">${icon('warn', { small: true })}${needsTitle(vw.words.length)}</h3>
<p class="vw-line"><b>${M.voiceWhyLabel}</b> ${M.voiceNeedsWhy}</p>
<p class="vw-line"><b>${M.state.fix}</b> ${M.voiceNeedsFix}</p>
<table class="vw-table"><thead><tr><th scope="col">${M.voiceWordCol}</th><th scope="col">${M.voiceTimesCol}</th><th scope="col">${M.voiceSoundCol}</th></tr></thead><tbody>${vw.words.map((w, i) => rowView(vw, w, i))}</tbody></table>
${vw.error ? html`<p class="mk-err" role="alert">${icon('warn', { small: true })}<span>${vw.error}</span></p>` : ''}
<div class="vw-acts"><button type="button" class="btn y vw-btn" data-act="vw-save"${on ? '' : html` disabled`}${vw.busy ? html` aria-busy="true"` : ''}>${M.voiceNeedsSave}</button><button type="button" class="btn vw-btn" data-act="vw-dismiss"${vw.busy ? html` disabled` : ''}>${M.voiceNotNow}</button></div>
<p class="mk-note">${M.voiceHeardReminder}</p></section>`;
}

const noticeView = (text) => html`<section class="vw" role="alert"><p class="vw-line">${icon('warn', { small: true })}${text}</p></section>`;

const doneView = () => html`<section class="vw" aria-live="polite"><p class="vw-line vw-ok">${icon('check', { small: true })}${M.voiceQueued}</p><p class="mk-note">${M.voiceHeardReminder}</p></section>`;

const readingsView = (list) => html`<div class="vw-readings">${list.map((w) => html`<p class="mk-note">${fmt(M.voiceTwoReadings, { word: w.word })}</p>`)}</div>`;

/** vw = the list state with what he typed (null before it loads): the list, the "saved" note, or only the two-readings notes. */
export function voiceWordsView(vw) {
  if (!vw) return '';
  if (vw.notice) return noticeView(vw.notice);
  if (vw.done) return doneView();
  if (wordsAsked(vw)) return listView(vw);
  return vw.twoReadings.length ? readingsView(vw.twoReadings) : '';
}

/** True while the list stands on the page: its Save is then the screen's next step, so no other button is black. */
export const wordsAsked = (vw) => Boolean(vw && !vw.notice && !vw.done && vw.stopped && vw.words.length && !vw.hidden);
