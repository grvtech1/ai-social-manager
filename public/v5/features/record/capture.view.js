// UI3 step 6: the recorder beside the script: what to record, the devices, the level, the count, Stop, the takes of this line and "Use this take".
// Pure: the session's state in, markup out. No inline style: the level is a native <meter>.
import { html } from '../../core/html.js';
import { icon } from '../../ui/icons.js';
import { STRINGS, fmt } from '../../strings/en.js';
import { CAPTURE as K, RECORD } from '../../strings/en.record.js';
import { WHOLE, clock, sizeText, limitStatus, limitOf, takesOf, chosenOf, canAdd, whyNoAdd, unsaved, MAX_TAKES } from './capture.model.js';
import { problemText } from './errors.model.js';
import { sendsShortView } from '../../core/send-truth.view.js';
import { makeReturn } from '../../core/return-target.js';
import { TAKES } from '../../strings/en.takes.js';
import { ADD } from '../../strings/en.add.js';

const option = (d, id) => html`<option value="${d.id}"${d.id === id ? html` selected` : ''}>${d.label || d.id}</option>`;
const select = (key, label, list, id) => html`<label class="rec-field"><span>${label}</span><select class="in" id="rec-${key}" data-device="${key}">${list.map((d) => option(d, id))}</select></label>`;

const sources = (st) => html`<fieldset class="rec-source"><legend>${K.sourceName}</legend>
${['voice', 'camera'].map((v) => html`<label class="rec-radio"><input type="radio" id="rec-src-${v}" name="rec-source" value="${v}" data-source="${v}"${st.source === v ? html` checked` : ''}${['asking', 'counting', 'recording'].includes(st.phase) ? html` disabled` : ''}><span>${v === 'voice' ? K.voiceOnly : K.camera}</span></label>`)}</fieldset>`;

/** The button that records (and what goes with it) stands in its own box: the phone keeps that box at the bottom, in thumb reach. */
const goBar = (inside) => html`<div class="rec-go">${inside}</div>`;

/** A problem: one sentence, the next step, and the one button that does it. `copy` = { url, name } adds "keep a copy". */
/** The live words of a recording: its length and size, and the warning from 80% of the most the server keeps. */
export const clockText = (st) => fmt(K.recordingSize, { s: clock(st.seconds), size: sizeText(st.bytes) });
export const warnText = (st) => (limitStatus(st.source, st.bytes) === 'warn' ? fmt(K.warnSize, { pct: Math.min(99, Math.round((st.bytes / limitOf(st.source)) * 100)) }) : '');

export function problemView(key, why, { copy = null, fixAct = 'fix' } = {}) {
  const p = problemText(key, why);
  return html`<div class="rec-problem" role="alert"><p><b>${p.text}</b> ${p.next}</p>${p.fix ? html`<button type="button" class="btn sm" data-act="${fixAct}">${p.fix}</button>` : ''}${copy ? html` <a class="btn sm" href="${copy.url}" download="${copy.name}">${K.keepCopy}</a>` : ''}</div>`;
}

const meter = (level) => html`<div class="rec-level"><label for="rec-meter">${K.micLevel}</label><meter id="rec-meter" min="0" max="100" low="8" value="${Math.round(level * 100)}">${Math.round(level * 100)}%</meter><p class="rec-hint" id="rec-levelsay" role="status">${level < 0.04 ? K.quiet : K.levelOk}</p></div>`;

function takeRow(t, i, chosen) {
  return html`<li class="rec-take${t.id === chosen?.id ? ' on' : ''}"><button type="button" class="btn sm" data-act="pick" data-take="${t.id}" aria-pressed="${t.id === chosen?.id ? 'true' : 'false'}">${fmt(K.takeN, { n: i + 1, s: clock(t.seconds) })}${t.used ? html` · ${K.usedLine}` : t.id === chosen?.id ? html` · ${K.picked}` : ''}</button></li>`;
}

function review(st, line, ui) {
  const take = chosenOf(st, line);
  if (!take) return '';
  const busy = st.savingId === take.id;
  const media = take.source === 'camera' ? html`<video class="rec-media" id="rec-media" src="${take.url}" controls playsinline aria-label="${K.watch}"></video>` : html`<audio class="rec-media" id="rec-media" src="${take.url}" controls aria-label="${K.listen}"></audio>`;
  if (take.used) return html`<div class="rec-review">${take.url ? media : ''}<p class="say" role="status">${K.used} ${ui.notes?.[take.id] ?? ''}</p></div>`;
  const copy = st.saveProblem ? { url: take.url, name: `${line === WHOLE ? 'script' : `line-${line + 1}`}-take.webm` } : null;
  return html`<div class="rec-review">${media}
<label class="consent"><input type="checkbox" id="rec-consent"${ui.consent ? html` checked` : ''}${busy ? html` disabled` : ''}>${STRINGS.edit.consent}</label>${ui.consentMsg ? html`<p class="say bad" role="alert">${K.needConsent}</p>` : ''}
${sendsShortView({ source: take.source, truth: ui.truth, back: makeReturn({ route: 'record', id: ui.id }) })}<div class="rec-row"><button type="button" class="btn k" data-act="use" aria-describedby="rec-sends"${busy ? html` disabled aria-busy="true"` : ''}>${busy ? K.using : K.use}</button><button type="button" class="btn" data-act="record"${busy || !canAdd(st, line) ? html` disabled` : ''}>${K.again}</button><button type="button" class="btn" data-act="del" data-take="${take.id}"${busy ? html` disabled` : ''}>${K.del}</button></div>
${st.saveProblem ? problemView(st.saveProblem.key, st.saveProblem.why, { copy, fixAct: st.saveProblem.key === 'unchecked' ? 'recheck' : 'use' }) : ''}</div>`;
}

function controls(st, line, ui) {
  const waiting = chosenOf(st, line);
  const black = !(waiting && !waiting.used) && !ui.added; // a take that waits for Use this take has the black button, under it; after his files it is Edit
  if (st.phase === 'idle' || st.phase === 'asking') {
    return goBar(html`<button type="button" class="btn${black ? ' k' : ''}" data-act="open"${st.phase === 'asking' ? html` disabled aria-busy="true"` : ''}>${icon('mic', { small: true })}${st.phase === 'asking' ? K.opening : K.open}</button>`);
  }
  if (st.phase === 'counting') return goBar(html`<p class="rec-count-big" role="status" aria-live="assertive">${fmt(K.counting, { n: st.count })}</p><button type="button" class="btn" data-act="cancel">${K.cancelCount}</button>`);
  if (st.phase === 'recording') return goBar(html`<p class="rec-live" role="status"><span class="rec-dot" aria-hidden="true"></span><span id="rec-clock">${clockText(st)}</span></p><p class="rec-hint" id="rec-warn" role="status">${warnText(st)}</p><button type="button" class="btn k" data-act="stop">${K.stop}</button>`);
  const no = whyNoAdd(st, line);
  const full = no !== null;
  const note = st.notice === 'limit' ? html`<p class="rec-problem" role="status">${K.limitStop}</p>` : '';
  return html`${note}${st.source === 'voice' ? html`<p class="rec-hint">${K.voiceWhole}</p>` : ''}${select('mic', K.mic, st.mics, st.micId)}${st.source === 'camera' ? select('cam', K.cam, st.cams, st.camId) : ''}${meter(st.level)}
${goBar(html`<button type="button" class="btn${black ? ' k' : ''}" data-act="record"${full ? html` disabled aria-describedby="rec-full"` : ''}><span class="rec-dot" aria-hidden="true"></span>${K.record}</button>`)}<div class="rec-row"><button type="button" class="btn sm" data-act="release">${K.closeCam}</button></div>${full ? html`<p class="rec-hint" id="rec-full">${no === 'memory' ? K.memoryFull : fmt(K.tooMany, { n: MAX_TAKES })}</p>` : ''}`;
}

/** The other way in, while nothing is recorded and no take waits to be saved: the videos he filmed with something else (add/add.sheet.js). */
const filmed = (st) => (['idle', 'problem'].includes(st.phase) && !unsaved(st).length ? html`<p class="rec-filmed">${ADD.filmed} <button type="button" class="btn sm" data-act="addFiles">${K.addFiles}</button></p>` : '');

/** One sentence when the browser could not store a take: the one being recorded, or one of this line that is not saved. */
function onlyPageNote(st, list) {
  const id = st.phase === 'recording' ? st.recId : list.find((t) => !t.used && st.onlyPage[t.id])?.id;
  const why = st.onlyPage[id];
  return why ? html`<p class="rec-problem" role="status">${why === 'space' ? K.onlyPageRoom : K.onlyPage}</p>` : '';
}

/** line = the 0-based line on screen; ui = { consent, consentMsg, id, added: what the app said when his files were saved }. */
export function captureView(st, line, ui) {
  const list = takesOf(st, line);
  const problem = st.phase === 'problem' && st.problem ? problemView(st.problem.key, st.problem.why, { fixAct: st.problem.key === 'noCam' ? 'voice' : 'fix' }) : '';
  return html`<section class="box rec-capture" aria-labelledby="rec-h"><h2 id="rec-h">${line === WHOLE ? K.headingAll : K.heading}</h2>${sources(st)}${problem}${st.phase === 'problem' ? '' : controls(st, line, ui)}${filmed(st)}${onlyPageNote(st, list)}
${list.length ? html`<div class="rec-takes"><h3>${K.takes}</h3><ul>${list.map((t, i) => takeRow(t, i, chosenOf(st, line)))}</ul></div>` : ''}${review(st, line, ui)}
${list.some((t) => !t.used) ? html`<p class="rec-hint" role="status">${K.unsaved}</p>` : ''}
${ui.added ? html`<p class="say">${ui.added}</p>` : html`<p class="rec-hint">${K.local}</p>`}${ui.wayOn?.make ? html`<a class="btn sm" href="#/make/${encodeURIComponent(ui.id)}">${K.toMake}</a>` : ''}${ui.wayOn?.edit ? html`<a class="btn ${ui.added ? 'k' : 'sm'}" href="#/edit/${encodeURIComponent(ui.id)}">${RECORD.toEdit}</a><a class="link" href="#/takes/${encodeURIComponent(ui.id)}">${TAKES.entry}</a>` : ''}</section>`;
}
