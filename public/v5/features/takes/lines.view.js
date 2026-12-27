// "Your lines" on the Takes screen: one paper sheet, a row for each line of the script, the lines no take holds first.
// Under an open row: the words of one take on a paper strip. Pure. No style attributes.
import { fmt } from '../../strings/en.js';
import { LINES } from '../../strings/en.takes-lines.js';
import { html } from '../../core/html.js';

const enc = encodeURIComponent;
const off = (when) => (when ? html` disabled` : '');
const act = (ui, name, line, label, { cls = 'btn sm', aria = '', locked = false } = {}) => html`<button type="button" class="${cls}" data-act="${name}" data-line="${line}" data-focus="${name}:${line}"${aria ? html` aria-label="${aria}"` : ''}${off(ui.busy || locked)}>${label}</button>`;

/** What a button of this row is called when it is read out: two sentences of one line are told apart by their words. */
const named = (row, whole, part) => fmt(row.several ? part : whole, { n: row.n, text: row.text });

function actions(row, model, ui) {
  if (model.chooser?.lineId === row.id) return '';
  const locked = model.stale;
  // The whole line is recorded, not one sentence of it: the button names the line, as Record does.
  const again = row.again ? html`<a class="btn sm" href="#/record/${enc(ui.id)}?line=${enc(row.sceneId)}">${fmt(LINES.again, { n: row.n })}</a>` : '';
  if (row.state === 'missing') {
    if (model.pointOnly) return again ? html`<div class="tk-line-acts">${again}</div>` : '';
    return html`<div class="tk-line-acts">
${act(ui, 'line-choose', row.id, LINES.choose, { aria: named(row, LINES.chooseLabel, LINES.chooseLabelPart), locked })}
${act(ui, 'line-leave', row.id, LINES.leave, { aria: named(row, LINES.leaveLabel, LINES.leaveLabelPart), locked })}
${again}</div>`;
  }
  if (row.state !== 'left' || model.pointOnly) return '';
  return html`<div class="tk-line-acts">${act(ui, 'line-back', row.id, LINES.putBack, { cls: 'tk-link', aria: named(row, LINES.putBackLabel, LINES.putBackLabelPart), locked })}</div>`;
}

const chip = (ui, w) => html`<button type="button" class="tk-pick${w.inside ? ' in' : ''}${w.edge ? ` ${w.edge}` : ''}" data-act="line-word" data-i="${w.i}" data-focus="line-word:${w.i}" aria-pressed="${w.inside ? 'true' : 'false'}"${off(ui.busy)}>${w.edge ? html`<span class="tk-edge">${w.edge === 'first' ? LINES.firstWord : LINES.lastWord}</span> ` : ''}${w.text}</button>`;

function chooser(model, ui) {
  const c = model.chooser;
  if (!c.takes.length) return html`<div class="tk-choose"><p>${LINES.noWords}</p><button type="button" class="btn sm" data-act="line-close" data-focus="line-close">${LINES.cancel}</button></div>`;
  const { verdict } = c;
  return html`<div class="tk-choose" role="group" aria-label="${named(c, LINES.chooseLabel, LINES.chooseLabelPart)}">
<div class="tk-which"><span>${LINES.whichTake}</span>${c.takes.map((t) => html`<button type="button" class="btn sm${t.on ? ' on' : ''}" data-act="line-take" data-take="${t.id}" data-focus="line-take:${t.id}" aria-pressed="${t.on ? 'true' : 'false'}"${off(ui.busy)}>${t.label}</button>`)}</div>
${c.take ? html`<div class="tk-choose-grid"><div class="tk-choose-play" data-player="${c.take.id}"></div>
<div class="tk-paper" role="group" tabindex="-1" aria-label="${fmt(LINES.wordsOf, { take: c.take.label })}">${c.words.map((w) => chip(ui, w))}</div></div>` : ''}
<p class="tk-verdict ${verdict.tone}">${verdict.text}${verdict.missing.length ? html` ${verdict.missing.map((w) => html`<mark>${w}</mark> `)}` : ''}</p>
<div class="tk-choose-acts">
<button type="button" class="btn sm k" data-act="line-use" data-focus="line-use"${off(ui.busy || !c.canUse)}>${LINES.use}</button>
<button type="button" class="btn sm" data-act="line-hear" data-focus="line-hear"${off(!c.span)}>${LINES.hear}</button>
<button type="button" class="tk-link" data-act="line-close" data-focus="line-close">${LINES.cancel}</button></div></div>`;
}

function after(row, ui) {
  const said = ui.lineSaid;
  if (said?.line !== row.id) return '';
  return html`<p class="tk-said-line ${said.tone}">${said.text}${said.edit ? html` <a href="#/edit/${enc(ui.id)}" data-focus="line-said:${row.id}">${LINES.hearThere}</a>` : ''}</p>`;
}

const rowView = (row, model, ui) => html`<li class="tk-line ${row.state}" data-row="${row.id}">
<p class="tk-line-text">${row.text}</p>
<p class="tk-line-from">${row.from}${row.inEdit ? html` <span class="tk-line-unsaved">${LINES.inEdit}</span>` : ''}</p>
${actions(row, model, ui)}${after(row, ui)}${model.chooser?.lineId === row.id ? chooser(model, ui) : ''}</li>`;

/** One line of the script: its number once, then its sentences. */
const pointView = (point, model, ui) => html`<li class="tk-point"><span class="tk-line-n">${fmt(LINES.line, { n: point.n })}</span>
<ol class="tk-sentences">${point.rows.map((row) => rowView(row, model, ui))}</ol></li>`;

/** The sheet, or nothing while no take was chosen yet. */
export function linesView(model, ui) {
  if (!model) return '';
  const stale = model.stale ? html`<p class="tk-lines-note">${LINES.stale} <a href="#/edit/${enc(ui.id)}">${LINES.toEdit}</a></p>` : '';
  const failed = ui.draftFailed ? html`<p class="tk-lines-note" role="alert">${LINES.noRead} ${ui.draftFailed} <button type="button" class="tk-link" data-act="line-read" data-focus="line-read">${LINES.retry}</button></p>` : '';
  return html`<section class="tk-lines" aria-labelledby="tk-lines-h">
<header><h2 id="tk-lines-h">${LINES.title}</h2><p class="tk-lines-sum${model.missing ? ' bad' : ''}">${model.summary}</p></header>
${model.pointOnly ? html`<p class="tk-lines-note">${LINES.point}</p>` : ''}${stale}${failed}
<ol class="tk-line-list">${model.points.map((point) => pointView(point, model, ui))}</ol></section>`;
}
