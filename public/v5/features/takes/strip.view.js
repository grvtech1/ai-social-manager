// One take as a strip of the contact sheet: its frames, what the app knows of it, and, when open, the player, his words and
// what he can do with it. Pure: the model in, escaped markup out. No style attributes.
import { fmt } from '../../strings/en.js';
import { TAKES } from '../../strings/en.takes.js';
import { html } from '../../core/html.js';
import { icon } from '../../ui/icons.js';
import { MAX_PARTS, clockText, namedText, partFor, partText, partsUnder } from './marks.model.js';

const attr = (ui) => (ui.busy ? html` disabled` : '');
const button = (ui, act, take, label, { cls = 'btn sm', extra = '', focus = `${act}:${take}` } = {}) => html`<button type="button" class="${cls}" data-act="${act}" data-take="${take}" data-focus="${focus}"${extra}${attr(ui)}>${label}</button>`;

/** A question with the safe answer first: nothing is lost without his press on a button that says it. */
export function askView(ui, { text, yes, no, extra = '' }) {
  return html`<div class="confirm tk-ask" role="alertdialog" aria-label="${text}"><p>${text}${extra ? html` <b>${extra}</b>` : ''}</p><div class="acts">
<button type="button" class="btn sm" data-act="ask-no" data-focus="ask-no"${attr(ui)}>${no}</button>
<button type="button" class="btn sm k" data-act="ask-yes" data-focus="ask-yes"${attr(ui)}>${yes}</button></div></div>`;
}

const TICK = html`<svg class="tk-tick" viewBox="0 0 24 20" aria-hidden="true"><path d="M2 11.5c2.5 1.5 4.6 3.8 6 6C11 10.500 16 4.800 22 2"/></svg>`;

function frames(strip) {
  if (!strip.frames.length) return html`<p class="tk-noframes">${TAKES.noFrames}</p>`;
  const id = encodeURIComponent(strip.id);
  return html`<div class="tk-film" role="group" tabindex="0" aria-label="${fmt(TAKES.framesLabel, { take: strip.label })}">${strip.frames.map((t) => html`<img src="/api/takes/${id}/frame?t=${t}" alt="" loading="lazy" decoding="async" width="54" height="96">`)}</div>`;
}

const head = (strip) => html`<header class="tk-head"><h3 id="tk-${strip.id}">${strip.label}</h3>
<span class="tk-when">${[strip.length, strip.added].filter(Boolean).join(' · ')}</span>
<span class="tk-state ${strip.state}">${strip.stateText}</span></header>`;

function facts(strip) {
  const use = strip.out
    ? html`<p class="tk-use out">${strip.outText}</p>`
    : strip.used ? html`<p class="tk-use">${TICK}<span>${strip.used.text}</span></p>` : html`<p class="tk-use none">${TAKES.notUsed}</p>`;
  const why = strip.state === 'failed' ? html`<p class="tk-why"><b>${fmt(TAKES.failedWhy, { why: strip.why.replace(/\.$/, '') })}</b> ${TAKES.failedNext}</p>` : strip.why ? html`<p class="tk-why">${strip.why}</p>` : '';
  return html`${use}<p class="tk-facts">${[strip.saysText && `${strip.saysText}.`, strip.sound].filter(Boolean).join(' ')}</p>${why}`;
}

function word(ui, strip, w) {
  const marking = ui.marking?.take === strip.id ? ui.marking : null;
  const lo = marking?.first === null || !marking ? null : Math.min(marking.first, marking.last ?? marking.first);
  const hi = lo === null ? null : Math.max(marking.first, marking.last ?? marking.first);
  const picked = lo !== null && w.i >= lo && w.i <= hi;
  const label = w.out ? fmt(TAKES.struck, { word: w.text }) : marking ? w.text : fmt(TAKES.wordFrom, { word: w.text, at: clockText(w.start) });
  return html`<button type="button" class="tk-word${w.out ? ' struck' : ''}${picked ? ' picked' : ''}" data-act="word" data-take="${strip.id}" data-i="${w.i}" data-start="${w.start}" data-focus="word:${strip.id}:${w.i}" aria-label="${label}"${marking ? html` aria-pressed="${picked ? 'true' : 'false'}"` : ''}>${w.text}</button> `;
}

/** While he marks: which word to press next, what he picked and what it means, before anything is saved. */
function markBar(ui, strip) {
  const m = ui.marking?.take === strip.id ? ui.marking : null;
  if (!m) {
    if (!strip.words.length) return '';
    return strip.parts.length >= MAX_PARTS ? html`<p class="tk-note">${fmt(TAKES.markFull, { n: strip.parts.length })}</p>` : button(ui, 'mark', strip.id, TAKES.mark);
  }
  const stop = button(ui, 'mark-stop', strip.id, TAKES.markStop, { cls: 'btn sm' });
  if (m.first === null) return html`<div class="tk-markbar"><p><b>${TAKES.markFirst}</b></p>${stop}</div>`;
  const range = partFor(strip.words, m.first, m.last ?? m.first);
  const under = strip.used ? partsUnder(strip.used.parts, range) : [];
  const hits = under.length ? html`<p class="tk-note">${fmt(TAKES.markUsed, { what: namedText(strip.used.unit, under.map((p) => p.n)) })}</p>` : '';
  return html`<div class="tk-markbar">${m.last === null ? html`<p><b>${TAKES.markLast}</b></p>` : ''}<p>${fmt(TAKES.markPicked, { text: partText(strip.words, range) })}</p>${hits}
<div class="acts">${button(ui, 'mark-save', strip.id, TAKES.markSave, { cls: 'btn sm k' })}${stop}</div></div>`;
}

const partList = (ui, strip) => (strip.parts.length ? html`<div class="tk-parts"><h4>${TAKES.partsHead}</h4><ul>${strip.parts.map((p) => html`<li><span class="struck">${p.label}</span>
<button type="button" class="btn sm" data-act="part-back" data-take="${strip.id}" data-i="${p.index}" data-focus="part-back:${strip.id}:${p.index}" aria-label="${TAKES.partBack}: ${p.label}"${attr(ui)}>${TAKES.partBack}</button></li>`)}</ul></div>` : '');

function wordsBox(ui, strip) {
  const body = strip.words.length
    ? html`<p class="tk-hint">${TAKES.pressToJump}</p><div class="tk-words">${strip.words.map((w) => word(ui, strip, w))}</div>`
    : html`<p class="tk-hint">${strip.wordsMissing ? TAKES.noWordsNow : strip.hasWords ? strip.stateText : TAKES.noWordsYet}</p>`;
  return html`<div class="tk-said"><h4>${TAKES.wordsHead}</h4>${body}${markBar(ui, strip)}${partList(ui, strip)}</div>`;
}

function questionFor(ui, strip, model) {
  if (ui.ask?.take !== strip.id) return '';
  if (ui.ask.kind === 'out') return askView(ui, { text: fmt(TAKES.askOut, { take: strip.label, what: strip.used?.what ?? '' }), yes: TAKES.askOutYes, no: TAKES.askOutNo });
  if (ui.ask.kind === 'hear') return askView(ui, { text: fmt(TAKES.askHear, { take: strip.label }), yes: TAKES.askHearYes, no: TAKES.askHearNo, extra: `${strip.where}${model.unheardCount ? ` ${TAKES.hearAlso}` : ''}` });
  return askView(ui, { text: fmt(TAKES.askRemove, { take: strip.label, name: strip.name }), yes: TAKES.askRemoveYes, no: TAKES.askRemoveNo });
}

/** What the marking asks for now, for someone who does not see the bar: '' when he is not marking. */
export function markingSaid(strip, marking) {
  if (!strip || !marking) return '';
  if (marking.first === null) return TAKES.markFirst;
  const text = fmt(TAKES.markPicked, { text: partText(strip.words, partFor(strip.words, marking.first, marking.last ?? marking.first)) });
  return marking.last === null ? `${text} ${TAKES.markLast}` : text;
}

/** Hearing again, leaving out and removing: only what the app can do today, with the reason when it cannot. */
function actions(ui, strip, model) {
  const open = ui.open === strip.id;
  // A button whose question is open above is not shown a second time.
  const asking = ui.ask?.take === strip.id ? ui.ask.kind : null;
  const listen = button(ui, 'open', strip.id, open ? TAKES.close : TAKES.open, { cls: 'btn sm', extra: html` aria-expanded="${open ? 'true' : 'false'}"`, focus: `open:${strip.id}` });
  const leave = asking === 'out' ? '' : button(ui, 'out', strip.id, TAKES.leaveOut);
  const toggle = strip.out ? button(ui, 'back', strip.id, TAKES.putBack) : leave;
  const hearNow = !strip.hasWords && strip.canHear && asking !== 'hear' ? button(ui, 'hear', strip.id, TAKES.hearFirst) : '';
  // Listening to a take with no words listens to every such take: said before he presses.
  const also = hearNow && model.unheardCount > 1 ? html`<p class="tk-note">${TAKES.hearAlso}</p>` : '';
  // Closed, with no question after the press: where the sound goes is said here, before he presses.
  const goes = hearNow ? [strip.where, model.unheardCount > 1 ? TAKES.hearAlso : ''].filter(Boolean).join(' ') : '';
  if (!open) return html`<div class="tk-acts">${listen}${hearNow}${toggle}</div>${goes ? html`<p class="tk-note">${goes}</p>` : ''}`;
  const hear = strip.canHear && asking !== 'hear' ? button(ui, 'hear', strip.id, strip.hasWords ? TAKES.hear : TAKES.hearFirst) : '';
  const where = strip.canHear ? strip.where : model.busy ? '' : strip.hearWhy;
  const remove = strip.canRemove && asking !== 'remove' ? button(ui, 'remove', strip.id, TAKES.remove, { cls: 'link tk-remove' }) : '';
  return html`<div class="tk-acts">${listen}${hear}${toggle}${remove}</div>
${where ? html`<p class="tk-note">${where}</p>` : ''}${also}${strip.keptWhy ? html`<p class="tk-note">${strip.keptWhy}</p>` : ''}`;
}

export function stripView(strip, model, ui) {
  const open = ui.open === strip.id;
  const said = ui.said?.take === strip.id ? html`<p class="tk-said-line ${ui.said.tone}">${ui.said.text}</p>` : '';
  return html`<li><article class="tk-strip${open ? ' open' : ''}${strip.out ? ' out' : ''}" data-strip="${strip.id}" aria-labelledby="tk-${strip.id}">
${head(strip)}${frames(strip)}<div class="tk-body">${facts(strip)}${said}${questionFor(ui, strip, model)}${actions(ui, strip, model)}</div>
${open ? html`<div class="tk-open"><div class="tk-player" data-player="${strip.id}"></div>${wordsBox(ui, strip)}</div>` : ''}</article></li>`;
}
